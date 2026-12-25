// Browser orchestrator for Stage 1 Lab Printout AI Extraction.
//
// Enforces demo-clinic offline isolation, routes BYOK requests through the
// stateless Cloudflare Worker relay (with Ollama local loopback bypass),
// performs at most one automatic schema-repair pass, and hands verified rows
// to the deterministic local verifier & summary builder.

import { getProvider, loadAIConfig, type AIConfig, type AIProvider } from '@/lib/ai';
import {
  buildLabExtractionPrompt,
  parseLabExtractionPayload,
  type LabExtractionResult,
} from '@/lib/lab-extraction-schema';
import { verifyLabExtraction, type VerifiedLabExtraction } from '@/lib/lab-verifier';
import { buildLabSummary, buildMetricsMap } from '@/lib/lab-summary';

export type LabAIErrorCode =
  | 'not-configured'
  | 'offline'
  | 'access-denied'
  | 'rate-limit'
  | 'bad-key'
  | 'timeout'
  | 'invalid-output'
  | 'network';

export type LabAIExtractInput = {
  clinicId: string;
  species: string;
  imageBase64: string;
  mimeType: string;
  getIdToken: () => Promise<string>;
  signal: AbortSignal;
  relayUrl?: string;
  fetcher?: typeof fetch;
};

export type LabAIExtractOutcome =
  | {
      kind: 'ok';
      verified: VerifiedLabExtraction;
      metrics: Record<string, string>;
      summary: string;
      source: 'deepseek' | 'other-byok' | 'demo';
    }
  | {
      kind: 'error';
      code: LabAIErrorCode;
      message: string;
    };

const REQUEST_TIMEOUT_MS = 25_000;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

/** Deterministic offline sample for demo-clinic; never sends network requests. */
export const DEMO_LAB_EXTRACTION: LabExtractionResult = {
  panelType: 'CBC',
  suggestedPanelName: 'Complete Blood Count (Demo Sample)',
  printedDate: null,
  rows: [
    {
      code: 'WBC',
      rawLabel: 'WBC',
      valueRaw: '21.8',
      numericValue: 21.8,
      unit: '10^9/L',
      refLow: 6.0,
      refHigh: 17.0,
      refRaw: '6.0–17.0',
      printedFlag: 'H',
      confidence: 'high',
    },
    {
      code: 'RBC',
      rawLabel: 'RBC',
      valueRaw: '6.9',
      numericValue: 6.9,
      unit: '10^12/L',
      refLow: 5.5,
      refHigh: 8.5,
      refRaw: '5.5–8.5',
      printedFlag: 'N',
      confidence: 'high',
    },
    {
      code: 'PLT',
      rawLabel: 'PLT',
      valueRaw: '165',
      numericValue: 165,
      unit: '10^9/L',
      refLow: 200,
      refHigh: 500,
      refRaw: '200–500',
      printedFlag: 'L',
      confidence: 'low',
      note: 'Demo sample low-confidence row',
    },
  ],
  unreadableNotes: ['Offline demo fixture — no real photo analysis or network call was performed.'],
};

const normalizeOrigin = (value?: string): string => {
  if (!value) return '';
  return value.trim().replace(/\/+$/, '');
};

export function configuredAIRelayUrl(): string {
  return normalizeOrigin(process.env.NEXT_PUBLIC_AI_RELAY_URL);
}

export function hasSavedLabAIConfig(): boolean {
  const config = loadAIConfig();
  if (!config || config.provider === 'custom') return false;
  const provider = getProvider(config.provider);
  const model = (config.model || provider.model).trim();
  const key = (config.apiKey || '').trim();
  if (!model || !MODEL_ID_RE.test(model)) return false;
  if (provider.keyRequired && (!key || /[\r\n]/.test(key))) return false;
  return true;
}

type ProviderCallOutcome =
  | { ok: true; text: string }
  | { ok: false; code: LabAIErrorCode; message: string };

function buildProviderBody(
  provider: AIProvider,
  model: string,
  prompt: string,
  imageBase64: string,
  mimeType: string,
): Record<string, unknown> {
  if (provider.wire === 'gemini') {
    return {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: imageBase64 } },
          ],
        },
      ],
      generationConfig: { responseMimeType: 'application/json' },
    };
  }

  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: 'high' },
          },
        ],
      },
    ],
    response_format: { type: 'json_object' },
  };
}

function extractModelText(provider: AIProvider, data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  if (provider.wire === 'gemini') {
    const candidates = (data as { candidates?: { content?: { parts?: { text?: unknown; thought?: unknown }[] } }[] }).candidates;
    const parts = candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts
      .flatMap(part => (!part?.thought && typeof part?.text === 'string' ? [part.text] : []))
      .join('')
      .trim();
  }
  const choices = (data as { choices?: { message?: { content?: unknown } }[] }).choices;
  const content = choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

function mapHttpError(status: number, usedRelay: boolean): { code: LabAIErrorCode; message: string } {
  if (status === 401) {
    return { code: 'bad-key', message: 'The AI provider rejected the API key. Check your key in Clinic Setup.' };
  }
  if (status === 403) {
    return {
      code: 'access-denied',
      message: usedRelay
        ? 'Clinic AI access could not be verified. Confirm your membership and that AI is enabled in Clinic Setup.'
        : 'Access denied by the AI provider. Check your key and permissions in Clinic Setup.',
    };
  }
  if (status === 404) {
    return { code: 'bad-key', message: 'The configured model was not found. Check the Model ID in Clinic Setup (for DeepSeek vision, use deepseek-flash).' };
  }
  if (status === 413) {
    return { code: 'network', message: 'The lab printout image is too large to send. Try cropping or re-uploading a smaller photo.' };
  }
  if (status === 429) {
    return { code: 'rate-limit', message: 'The AI provider hit a rate or quota limit. Wait a moment and try again.' };
  }
  if (status === 504) {
    return { code: 'timeout', message: 'The AI printout read timed out. Try again with a clearer or closer photo.' };
  }
  return { code: 'network', message: 'The AI service could not process this printout right now. Manual entry still works.' };
}

async function sendExtractionCall(params: {
  config: AIConfig;
  provider: AIProvider;
  model: string;
  clinicId: string;
  prompt: string;
  imageBase64: string;
  mimeType: string;
  relayUrl: string;
  getIdToken: () => Promise<string>;
  signal: AbortSignal;
  fetcher: typeof fetch;
}): Promise<ProviderCallOutcome> {
  const { config, provider, model, clinicId, prompt, imageBase64, mimeType, relayUrl, getIdToken, signal, fetcher } = params;
  const body = buildProviderBody(provider, model, prompt, imageBase64, mimeType);
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);

  let url: string;
  let headers: Record<string, string>;
  let payload: unknown;
  const useRelay = provider.id !== 'ollama' && Boolean(relayUrl);

  if (useRelay) {
    let token: string;
    try {
      token = await getIdToken();
    } catch {
      return { ok: false, code: 'access-denied', message: 'Could not verify your signed-in session. Try again.' };
    }
    if (signal.aborted) {
      return { ok: false, code: 'timeout', message: 'Printout reading was canceled.' };
    }
    url = `${relayUrl}/v1/chat`;
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-AI-Provider-Key': config.apiKey.trim(),
    };
    payload = { clinicId, provider: provider.id, model, body };
  } else if (provider.wire === 'gemini') {
    url = `${provider.baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey.trim(),
    };
    payload = body;
  } else {
    url = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    headers = {
      'Content-Type': 'application/json',
      ...(config.apiKey.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
    };
    payload = body;
  }

  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      credentials: 'omit',
      redirect: 'error',
      signal: requestSignal,
    });
  } catch {
    if (signal.aborted || requestSignal.aborted) {
      return { ok: false, code: 'timeout', message: 'The AI printout read timed out or was canceled.' };
    }
    if (provider.id === 'deepseek' && !useRelay) {
      return {
        ok: false,
        code: 'network',
        message: 'Could not reach DeepSeek directly from this browser (CORS). Configure the clinic AI relay URL or use another provider.',
      };
    }
    return {
      ok: false,
      code: 'network',
      message: 'Could not reach the AI service. Check your connection and try again.',
    };
  }

  if (!response.ok) {
    const mapped = mapHttpError(response.status, useRelay);
    return { ok: false, ...mapped };
  }

  const data = await response.json().catch(() => null);
  const text = extractModelText(provider, data);
  if (!text) {
    return { ok: false, code: 'invalid-output', message: 'The AI model returned an empty response. Try a clearer photo or enter metrics manually.' };
  }
  return { ok: true, text };
}

export async function extractLabPrintoutWithAI(input: LabAIExtractInput): Promise<LabAIExtractOutcome> {
  // Demo workspace is strictly 100% offline with zero network calls.
  if (input.clinicId === 'demo-clinic') {
    const verified = verifyLabExtraction(DEMO_LAB_EXTRACTION);
    return {
      kind: 'ok',
      verified,
      metrics: buildMetricsMap(verified.rows),
      summary: buildLabSummary(verified),
      source: 'demo',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      kind: 'error',
      code: 'offline',
      message: 'Reconnect to read printout with AI; manual entry still works.',
    };
  }

  const config = loadAIConfig();
  if (!config || config.provider === 'custom') {
    return {
      kind: 'error',
      code: 'not-configured',
      message: 'AI is not configured on this browser. Add your provider and API key in Clinic Setup.',
    };
  }

  const provider = getProvider(config.provider);
  const model = (config.model || provider.model).trim();
  const apiKey = (config.apiKey || '').trim();
  if (!model || !MODEL_ID_RE.test(model) || (provider.keyRequired && (!apiKey || /[\r\n]/.test(apiKey)))) {
    return {
      kind: 'error',
      code: 'not-configured',
      message: 'Check your saved provider, model, and API key in Clinic Setup.',
    };
  }

  const relayUrl = normalizeOrigin(input.relayUrl ?? configuredAIRelayUrl());
  const fetcher = input.fetcher ?? fetch;
  const baseParams = {
    config: { ...config, apiKey, model },
    provider,
    model,
    clinicId: input.clinicId,
    imageBase64: input.imageBase64,
    mimeType: input.mimeType,
    relayUrl,
    getIdToken: input.getIdToken,
    signal: input.signal,
    fetcher,
  };

  const firstCall = await sendExtractionCall({
    ...baseParams,
    prompt: buildLabExtractionPrompt(input.species),
  });
  if (!firstCall.ok) {
    return { kind: 'error', code: firstCall.code, message: firstCall.message };
  }

  let parsed = parseLabExtractionPayload(firstCall.text);
  if (!parsed.ok) {
    if (input.signal.aborted) {
      return { kind: 'error', code: 'timeout', message: 'Printout reading was canceled.' };
    }
    const repairCall = await sendExtractionCall({
      ...baseParams,
      prompt: buildLabExtractionPrompt(input.species, parsed.problem),
    });
    if (!repairCall.ok) {
      return { kind: 'error', code: repairCall.code, message: repairCall.message };
    }
    parsed = parseLabExtractionPayload(repairCall.text);
    if (!parsed.ok) {
      return {
        kind: 'error',
        code: 'invalid-output',
        message: 'Could not structure the printout cleanly. Try a straighter, closer photo or enter rows manually.',
      };
    }
  }

  const verified = verifyLabExtraction(parsed.value);
  return {
    kind: 'ok',
    verified,
    metrics: buildMetricsMap(verified.rows),
    summary: buildLabSummary(verified),
    source: provider.id === 'deepseek' ? 'deepseek' : 'other-byok',
  };
}
