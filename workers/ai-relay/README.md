# AI Relay Worker (Stateless BYOK Proxy)

This standalone Cloudflare Worker solves browser CORS blocks (such as calling
`https://api.deepseek.com` from a browser) while keeping VetCloudPro 100% BYOK
and static-export compatible.

## Security & Privacy Invariants

- **Zero key custody:** Stores no AI API keys, no Admin SDK credentials, and no
  KV/R2/database bindings. Forwards `X-AI-Provider-Key` strictly for the single
  request and strips the Firebase ID token before calling the upstream provider.
- **Firestore rules remain the authority:** Verifies live clinic membership
  (`clinics/{clinicId}/members/{uid}`) and clinic AI enablement
  (`clinics/{clinicId}.aiEnabled === true`) via Firestore REST API using the
  caller's own Firebase ID token.
- **No SSRF:** Only forwards to hardcoded HTTPS endpoints for allowlisted
  providers (`deepseek`, `openai`, `openrouter`, `groq`, `mistral`, `gemini`).
  Custom URLs are rejected (`400`).
- **Bounded & non-logging:** Enforces exact `ALLOWED_ORIGINS` (no wildcard),
  2.5 MiB body limit (`413`), 25s timeout (`504`), `Cache-Control: no-store`,
  `redirect: 'error'`, and zero request/response/key logging.

## Local Tests

```sh
node --test tests/ai-relay.test.mjs
```

## Activation Requires Separate Owner Approval

Do not deploy or set `NEXT_PUBLIC_AI_RELAY_URL` in production without explicit
owner approval per `docs/maintenance/production.md`. Production builds force
`NEXT_PUBLIC_AI_RELAY_URL` empty until separately approved.
