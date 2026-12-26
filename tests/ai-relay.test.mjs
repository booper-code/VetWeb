import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const built = await build({
  stdin: {
    contents: `export * from './workers/ai-relay/src/index';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const {
  AI_RELAY_BODY_LIMIT_BYTES,
  AI_RELAY_PROVIDERS,
  handleAIRelay,
} = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const env = {
  FIREBASE_PROJECT_ID: 'demo-vetcloud-rules',
  ALLOWED_ORIGINS: 'http://127.0.0.1:3000,https://staging.example.invalid',
};
const origin = 'http://127.0.0.1:3000';
const firebaseToken = `fake.${Buffer.from(JSON.stringify({
  sub: 'member-uid-1',
  aud: env.FIREBASE_PROJECT_ID,
  iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
  exp: Math.floor(Date.now() / 1000) + 3600,
})).toString('base64url')}.fake`;

const json = (value, status = 200) => Response.json(value, { status });

const makeRequest = (overrides = {}) => {
  const {
    url = 'https://relay.example/v1/chat',
    method = 'POST',
    requestOrigin = origin,
    auth = `Bearer ${firebaseToken}`,
    providerKey = 'sk-test-secret-1234',
    contentType = 'application/json',
    body = JSON.stringify({
      clinicId: 'clinic-1',
      provider: 'deepseek',
      model: 'deepseek-flash',
      body: { model: 'deepseek-flash', messages: [{ role: 'user', content: 'hi' }] },
    }),
  } = overrides;
  const headers = new Headers();
  if (requestOrigin !== null) headers.set('Origin', requestOrigin);
  if (auth !== null) headers.set('Authorization', auth);
  if (providerKey !== null) headers.set('X-AI-Provider-Key', providerKey);
  if (contentType !== null) headers.set('Content-Type', contentType);
  return new Request(url, { method, headers, body: method === 'OPTIONS' ? undefined : body });
};

const allowFirestore = (url) => {
  if (String(url).includes('/members/')) {
    return json({ fields: { role: { stringValue: 'member' } } });
  }
  if (String(url).includes('mask.fieldPaths=aiEnabled')) {
    return json({ fields: { aiEnabled: { booleanValue: true } } });
  }
  return null;
};

test('CORS enforces exact ALLOWED_ORIGINS and supports OPTIONS preflight', async () => {
  const badOrigin = await handleAIRelay(makeRequest({ requestOrigin: 'https://evil.example' }), env);
  assert.equal(badOrigin.status, 403);

  const missingOrigin = await handleAIRelay(makeRequest({ requestOrigin: null }), env);
  assert.equal(missingOrigin.status, 403);

  const preflight = await handleAIRelay(makeRequest({ method: 'OPTIONS' }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /X-AI-Provider-Key/i);
});

test('rejects missing/malformed Firebase token, non-member, or aiEnabled=false before calling upstream', async () => {
  let upstreamCalled = false;
  const noAuth = await handleAIRelay(makeRequest({ auth: null }), env, async () => {
    upstreamCalled = true;
    return json({});
  });
  assert.equal(noAuth.status, 403);
  assert.equal(upstreamCalled, false);

  const aiDisabled = await handleAIRelay(makeRequest(), env, async (url) => {
    if (String(url).includes('/members/')) return json({ fields: { role: { stringValue: 'owner' } } });
    if (String(url).includes('mask.fieldPaths=aiEnabled')) return json({ fields: { aiEnabled: { booleanValue: false } } });
    upstreamCalled = true;
    return json({});
  });
  assert.equal(aiDisabled.status, 403);
  assert.equal(upstreamCalled, false);

  const nonMember = await handleAIRelay(makeRequest(), env, async (url) => {
    if (String(url).includes('/members/')) return json({}, 404);
    if (String(url).includes('mask.fieldPaths=aiEnabled')) return json({ fields: { aiEnabled: { booleanValue: true } } });
    upstreamCalled = true;
    return json({});
  });
  assert.equal(nonMember.status, 403);
  assert.equal(upstreamCalled, false);
});

test('rejects disallowed provider / custom URL attempts (SSRF protection)', async () => {
  assert.equal('custom' in AI_RELAY_PROVIDERS, false);
  assert.equal('ollama' in AI_RELAY_PROVIDERS, false);

  let upstreamCalled = false;
  const res = await handleAIRelay(
    makeRequest({
      body: JSON.stringify({
        clinicId: 'clinic-1',
        provider: 'custom',
        model: 'evil',
        body: {},
      }),
    }),
    env,
    async (url) => {
      const fs = allowFirestore(url);
      if (fs) return fs;
      upstreamCalled = true;
      return json({});
    },
  );
  assert.equal(res.status, 400);
  assert.equal(upstreamCalled, false);
});

test('rejects oversized body > 2.5 MiB with 413 (Review Focus #2)', async () => {
  const huge = 'x'.repeat(AI_RELAY_BODY_LIMIT_BYTES + 1024);
  const res = await handleAIRelay(makeRequest({ body: huge }), env, async () => {
    throw new Error('should not call fetch');
  });
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.equal(data.error, 'payload-too-large');
});

test('forwards DeepSeek BYOK request cleanly, strips Firebase token, and sets no-store', async () => {
  const seen = [];
  const res = await handleAIRelay(makeRequest(), env, async (url, init) => {
    const fs = allowFirestore(url);
    if (fs) return fs;
    seen.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body });
    return json({ choices: [{ message: { content: '{"panelType":"CBC","rows":[]}' } }] });
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(seen[0].headers.authorization, 'Bearer sk-test-secret-1234');
  assert.equal(seen[0].headers['x-ai-provider-key'], undefined);
  const body = await res.json();
  assert.equal(body.choices[0].message.content, '{"panelType":"CBC","rows":[]}');
});

test('maps upstream 401/429/502 HTML errors cleanly without echoing API key (Review Focus #2)', async () => {
  const secretKey = 'sk-super-secret-do-not-echo';
  for (const [upstreamStatus, expectedStatus, expectedCode] of [
    [401, 401, 'bad-key'],
    [429, 429, 'rate-limit'],
    [502, 502, 'upstream-error'],
  ]) {
    const res = await handleAIRelay(
      makeRequest({ providerKey: secretKey }),
      env,
      async (url) => {
        const fs = allowFirestore(url);
        if (fs) return fs;
        return new Response(`<html><body>Bad Gateway ${secretKey}</body></html>`, {
          status: upstreamStatus,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    );
    assert.equal(res.status, expectedStatus);
    const text = await res.text();
    assert.doesNotMatch(text, new RegExp(secretKey));
    assert.equal(JSON.parse(text).error, expectedCode);
  }
});

test('rejects expired or missing-exp Firebase JWTs immediately before Firestore reads', async () => {
  let fetchCalled = false;
  const expiredToken = `fake.${Buffer.from(JSON.stringify({
    sub: 'member-uid-1',
    aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
    exp: Math.floor(Date.now() / 1000) - 60,
  })).toString('base64url')}.fake`;
  const missingExpToken = `fake.${Buffer.from(JSON.stringify({
    sub: 'member-uid-1',
    aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
  })).toString('base64url')}.fake`;

  for (const token of [expiredToken, missingExpToken]) {
    const res = await handleAIRelay(
      makeRequest({ auth: `Bearer ${token}` }),
      env,
      async () => {
        fetchCalled = true;
        return json({});
      },
    );
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'access-denied');
  }
  assert.equal(fetchCalled, false);
});

test('returns 400 invalid-request for invalid UTF-8 request body', async () => {
  const invalidUtf8 = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
  const res = await handleAIRelay(
    makeRequest({ body: invalidUtf8 }),
    env,
    async () => {
      throw new Error('should not call fetch');
    },
  );
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid-request');
});
