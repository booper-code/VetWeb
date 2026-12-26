import { normalizeClinicRole } from '../../../lib/clinic-role';

export type RelayEnv = {
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGINS: string;
};

export type RelayProviderId =
  | 'deepseek'
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'mistral'
  | 'gemini';

type ProviderTarget = {
  wire: 'openai' | 'gemini';
  url: string;
};

export const AI_RELAY_PROVIDERS: Readonly<Record<RelayProviderId, ProviderTarget>> = Object.freeze({
  deepseek: { wire: 'openai', url: 'https://api.deepseek.com/v1/chat/completions' },
  openai: { wire: 'openai', url: 'https://api.openai.com/v1/chat/completions' },
  openrouter: { wire: 'openai', url: 'https://openrouter.ai/api/v1/chat/completions' },
  groq: { wire: 'openai', url: 'https://api.groq.com/openai/v1/chat/completions' },
  mistral: { wire: 'openai', url: 'https://api.mistral.ai/v1/chat/completions' },
  gemini: { wire: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta' },
});

export const AI_RELAY_BODY_LIMIT_BYTES = 2_621_440; // 2.5 MiB
const TIMEOUT_MS = 25_000;
const FIRESTORE_API = 'https://firestore.googleapis.com/v1';
const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const RESOURCE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

type Value = { stringValue?: string; booleanValue?: boolean };
type Document = { fields?: Record<string, Value> };
type Transport = (url: string, init: RequestInit) => Promise<Response>;

class RelayError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

const bad = (code = 'invalid-request') => new RelayError(400, code);
const deny = () => new RelayError(403, 'access-denied');
const tooLarge = () => new RelayError(413, 'payload-too-large');
const unavailable = () => new RelayError(503, 'unavailable');

async function readBoundedJson(request: Request, signal: AbortSignal): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw bad();
  let total = 0;
  let text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) {
      cancel();
      throw bad();
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > AI_RELAY_BODY_LIMIT_BYTES) {
        cancel();
        throw tooLarge();
      }
      try {
        text += decoder.decode(value, { stream: true });
      } catch {
        cancel();
        throw bad();
      }
    }
    if (signal.aborted) throw bad();
    try {
      text += decoder.decode();
    } catch {
      throw bad();
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw bad();
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

/** Extract JWT subject only to construct the Firestore member path; Firebase verifies the signature on every read. */
function bearerSubject(token: string, project: string): string {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw deny();
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    if (
      typeof payload.sub === 'string'
      && RESOURCE_ID_RE.test(payload.sub)
      && payload.aud === project
      && payload.iss === `https://securetoken.google.com/${project}`
      && typeof payload.exp === 'number'
      && Number.isFinite(payload.exp)
      && payload.exp > Math.floor(Date.now() / 1000)
    ) {
      return payload.sub;
    }
  } catch {
    // Malformed JWT payload.
  }
  throw deny();
}

async function readFirestoreDoc(
  url: string,
  token: string,
  signal: AbortSignal,
  fetcher: Transport,
): Promise<Document> {
  const response = await fetcher(url, {
    method: 'GET',
    signal,
    redirect: 'error',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 401 || response.status === 403 || response.status === 404) throw deny();
  if (!response.ok) throw unavailable();
  return response.json() as Promise<Document>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isRelayProviderId(value: unknown): value is RelayProviderId {
  return typeof value === 'string' && Object.hasOwn(AI_RELAY_PROVIDERS, value);
}

export async function handleAIRelay(
  request: Request,
  env: RelayEnv,
  fetcher: Transport = fetch,
): Promise<Response> {
  const origin = request.headers.get('Origin');
  const headers = new Headers({
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  });
  const send = (payload: object, status: number) => Response.json(payload, { status, headers });

  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  if (!origin || !allowedOrigins.includes(origin)) {
    return send({ error: 'access-denied' }, 403);
  }
  headers.set('Access-Control-Allow-Origin', origin);

  if (new URL(request.url).pathname !== '/v1/chat') {
    return send({ error: 'invalid-request' }, 404);
  }

  if (request.method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Methods', 'POST');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-AI-Provider-Key');
    headers.set('Access-Control-Max-Age', '600');
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== 'POST') {
    return send({ error: 'invalid-request' }, 405);
  }

  if (typeof env.FIREBASE_PROJECT_ID !== 'string' || !PROJECT_ID_RE.test(env.FIREBASE_PROJECT_ID)) {
    return send({ error: 'unavailable' }, 503);
  }

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]);

  try {
    const authHeader = request.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ') || authHeader.length > 8192) throw deny();
    const firebaseToken = authHeader.slice(7);
    const uid = bearerSubject(firebaseToken, env.FIREBASE_PROJECT_ID);

    const providerKey = (request.headers.get('X-AI-Provider-Key') ?? '').trim();
    if (!providerKey || providerKey.length > 512 || /[\r\n]/.test(providerKey)) {
      throw bad('missing-provider-key');
    }

    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
      throw bad();
    }

    const envelope = await readBoundedJson(request, signal);
    if (!isPlainObject(envelope)) throw bad();

    const keys = Object.keys(envelope);
    if (
      keys.length !== 4
      || !Object.hasOwn(envelope, 'clinicId')
      || !Object.hasOwn(envelope, 'provider')
      || !Object.hasOwn(envelope, 'model')
      || !Object.hasOwn(envelope, 'body')
    ) {
      throw bad();
    }

    if (typeof envelope.clinicId !== 'string' || !RESOURCE_ID_RE.test(envelope.clinicId)) throw bad();
    if (!isRelayProviderId(envelope.provider)) throw bad('unsupported-provider');
    if (typeof envelope.model !== 'string' || !MODEL_ID_RE.test(envelope.model.trim())) throw bad();
    if (!isPlainObject(envelope.body)) throw bad();

    const model = envelope.model.trim();
    const clinicBase = `${FIRESTORE_API}/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/clinics/${envelope.clinicId}`;
    const [memberDoc, clinicDoc] = await Promise.all([
      readFirestoreDoc(`${clinicBase}/members/${uid}?mask.fieldPaths=role`, firebaseToken, signal, fetcher),
      readFirestoreDoc(`${clinicBase}?mask.fieldPaths=aiEnabled`, firebaseToken, signal, fetcher),
    ]);

    if (
      clinicDoc.fields?.aiEnabled?.booleanValue !== true
      || !normalizeClinicRole(memberDoc.fields?.role?.stringValue)
    ) {
      throw deny();
    }

    const target = AI_RELAY_PROVIDERS[envelope.provider];
    let upstreamUrl: string;
    const upstreamHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    let upstreamBody: Record<string, unknown>;

    if (target.wire === 'gemini') {
      upstreamUrl = `${target.url}/models/${encodeURIComponent(model)}:generateContent`;
      upstreamHeaders['x-goog-api-key'] = providerKey;
      upstreamBody = envelope.body;
    } else {
      upstreamUrl = target.url;
      upstreamHeaders.Authorization = `Bearer ${providerKey}`;
      upstreamBody = { ...envelope.body, model };
    }

    const upstreamResponse = await fetcher(upstreamUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: JSON.stringify(upstreamBody),
      redirect: 'error',
      cache: 'no-store',
      signal,
    });

    if (!upstreamResponse.ok) {
      if (upstreamResponse.status === 401 || upstreamResponse.status === 403) {
        return send({ error: 'bad-key' }, 401);
      }
      if (upstreamResponse.status === 429) {
        return send({ error: 'rate-limit' }, 429);
      }
      if (upstreamResponse.status === 404) {
        return send({ error: 'model-not-found' }, 404);
      }
      if (upstreamResponse.status === 400) {
        return send({ error: 'upstream-bad-request' }, 400);
      }
      return send({ error: 'upstream-error' }, 502);
    }

    let payload: unknown;
    try {
      payload = await upstreamResponse.json();
    } catch {
      return send({ error: 'upstream-error' }, 502);
    }

    if (!isPlainObject(payload)) {
      return send({ error: 'upstream-error' }, 502);
    }

    return send(payload, 200);
  } catch (error) {
    if (signal.aborted) return send({ error: 'timeout' }, 504);
    if (error instanceof RelayError) return send({ error: error.code }, error.status);
    return send({ error: 'unavailable' }, 503);
  }
}

const worker = {
  fetch: (request: Request, env: RelayEnv) => handleAIRelay(request, env),
};

export default worker;
