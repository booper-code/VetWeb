import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const makeStorage = (initial = null) => {
  let stored = initial ? JSON.stringify(initial) : null;
  return {
    getItem: (key) => (key === 'vetcloudpro.ai' ? stored : null),
    setItem: (key, val) => { if (key === 'vetcloudpro.ai') stored = val; },
    removeItem: (key) => { if (key === 'vetcloudpro.ai') stored = null; },
  };
};

const loadClient = (config = null, online = true) => {
  const localStorage = makeStorage(config);
  return loadSource('../../lib/lab-ai-client.ts', {}, {
    window: { localStorage },
    navigator: { onLine: online },
    AbortSignal,
    AbortController,
    Response,
    Headers,
    fetch: () => { throw new Error('unexpected global fetch'); },
  });
};

const validModelJson = JSON.stringify({
  panelType: 'CBC',
  suggestedPanelName: 'Complete Blood Count (CBC)',
  printedDate: '2026-12-20',
  rows: [
    { code: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
    { code: 'RBC', valueRaw: '6.8', numericValue: 6.8, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, printedFlag: 'N', confidence: 'high' },
  ],
  unreadableNotes: [],
});

test('demo-clinic returns deterministic offline fixture with zero network or auth calls', async () => {
  const { extractLabPrintoutWithAI } = loadClient(null, false);
  let called = false;
  const result = await extractLabPrintoutWithAI({
    clinicId: 'demo-clinic',
    species: 'Canine',
    imageBase64: 'AAAA',
    mimeType: 'image/jpeg',
    getIdToken: async () => { called = true; return 'tok'; },
    signal: new AbortController().signal,
    fetcher: async () => { called = true; return Response.json({}); },
  });
  assert.equal(called, false);
  assert.equal(result.kind, 'ok');
  assert.equal(result.source, 'demo');
  assert.ok(result.verified.rows.length > 0);
  assert.equal('metrics' in result, false);
  assert.match(result.summary, /Confirm highlighted values against the photo before saving/);
});

test('DeepSeek BYOK routes through relayUrl with Firebase token and X-AI-Provider-Key', async () => {
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-clinic-key',
  });
  const requests = [];
  const result = await extractLabPrintoutWithAI({
    clinicId: 'clinic-99',
    species: 'Canine',
    imageBase64: 'ZmFrZQ==',
    mimeType: 'image/jpeg',
    getIdToken: async () => 'fb-token-xyz',
    signal: new AbortController().signal,
    relayUrl: 'https://relay.example.invalid',
    fetcher: async (url, init) => {
      requests.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      return Response.json({ choices: [{ message: { content: validModelJson } }] });
    },
  });
  assert.equal(result.kind, 'ok');
  assert.equal(result.source, 'deepseek');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://relay.example.invalid/v1/chat');
  assert.equal(requests[0].headers.Authorization, 'Bearer fb-token-xyz');
  assert.equal(requests[0].headers['X-AI-Provider-Key'], 'sk-clinic-key');
  assert.equal(requests[0].body.clinicId, 'clinic-99');
  assert.equal(requests[0].body.provider, 'deepseek');
  assert.equal(requests[0].body.model, 'deepseek-flash');
  assert.equal(result.verified.flaggedCount, 1);
  assert.equal('metrics' in result, false);
  assert.match(result.summary, /• HIGH — WBC: 22\.4 10\^9\/L \(ref 6–17\)/);
});

test('Ollama bypasses cloud relay and sends directly to localhost:11434', async () => {
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'ollama',
    model: 'llava',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
  });
  let hitUrl = '';
  const result = await extractLabPrintoutWithAI({
    clinicId: 'clinic-99',
    species: 'Feline',
    imageBase64: 'ZmFrZQ==',
    mimeType: 'image/jpeg',
    getIdToken: async () => { throw new Error('should not request Firebase token for local Ollama'); },
    signal: new AbortController().signal,
    relayUrl: 'https://relay.example.invalid',
    fetcher: async (url) => {
      hitUrl = String(url);
      return Response.json({ choices: [{ message: { content: validModelJson } }] });
    },
  });
  assert.equal(result.kind, 'ok');
  assert.equal(hitUrl, 'http://localhost:11434/v1/chat/completions');
});

test('runs at most one automatic schema repair pass when first output is invalid JSON', async () => {
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-clinic-key',
  });
  let calls = 0;
  const result = await extractLabPrintoutWithAI({
    clinicId: 'clinic-99',
    species: 'Canine',
    imageBase64: 'ZmFrZQ==',
    mimeType: 'image/jpeg',
    getIdToken: async () => 'fb-tok',
    signal: new AbortController().signal,
    relayUrl: 'https://relay.example.invalid',
    fetcher: async () => {
      calls++;
      const content = calls === 1 ? 'Sure! Here are your results...' : validModelJson;
      return Response.json({ choices: [{ message: { content } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.kind, 'ok');
});

test('stops at 2 calls when repair also returns invalid output', async () => {
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-clinic-key',
  });
  let calls = 0;
  const result = await extractLabPrintoutWithAI({
    clinicId: 'clinic-99',
    species: 'Canine',
    imageBase64: 'ZmFrZQ==',
    mimeType: 'image/jpeg',
    getIdToken: async () => 'fb-tok',
    signal: new AbortController().signal,
    relayUrl: 'https://relay.example.invalid',
    fetcher: async () => {
      calls++;
      return Response.json({ choices: [{ message: { content: 'still not json' } }] });
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.kind, 'error');
  assert.equal(result.code, 'invalid-output');
});

test('aborting mid-flight stops immediately without issuing a repair call (Review Focus #3)', async () => {
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-clinic-key',
  });
  const controller = new AbortController();
  let calls = 0;
  const result = await extractLabPrintoutWithAI({
    clinicId: 'clinic-99',
    species: 'Canine',
    imageBase64: 'ZmFrZQ==',
    mimeType: 'image/jpeg',
    getIdToken: async () => 'fb-tok',
    signal: controller.signal,
    relayUrl: 'https://relay.example.invalid',
    fetcher: async () => {
      calls++;
      controller.abort();
      throw new Error('aborted');
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.kind, 'error');
  assert.equal(result.code, 'timeout');
});

test('maps relay 401/403/413/429/504 errors cleanly without leaking API key (Review Focus #2)', async () => {
  const secretKey = 'sk-never-leak-this';
  const { extractLabPrintoutWithAI } = loadClient({
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: secretKey,
  });
  for (const [status, expectedCode] of [
    [401, 'bad-key'],
    [403, 'access-denied'],
    [413, 'network'],
    [429, 'rate-limit'],
    [504, 'timeout'],
  ]) {
    const result = await extractLabPrintoutWithAI({
      clinicId: 'clinic-99',
      species: 'Canine',
      imageBase64: 'ZmFrZQ==',
      mimeType: 'image/jpeg',
      getIdToken: async () => 'fb-tok',
      signal: new AbortController().signal,
      relayUrl: 'https://relay.example.invalid',
      fetcher: async () => Response.json({ error: 'relay-err' }, { status }),
    });
    assert.equal(result.kind, 'error');
    assert.equal(result.code, expectedCode);
    assert.doesNotMatch(result.message, new RegExp(secretKey));
  }
});

test('Gemini default model is gemini-2.5-flash', () => {
  const { defaultAIConfig, getProvider } = loadSource('../../lib/ai.ts');
  assert.equal(getProvider('gemini').model, 'gemini-2.5-flash');
  assert.equal(defaultAIConfig('gemini').model, 'gemini-2.5-flash');
});
