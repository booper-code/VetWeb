# Lab Printout AI Harness (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Workspace note:** Execute this plan in a dedicated Git worktree/branch (`feat/lab-printout-ai-harness`) branched from the accepted integration point per `AGENTS.md`.

**Goal:** Add an accurate, strictly non-diagnostic AI printout-reading harness (DeepSeek vision extraction + deterministic math verifier + curated veterinary dictionary summary) inside **Patient Dossier → Medical Details → Clinical records and pictures**, routed through a stateless Cloudflare Worker BYOK relay so Clinic Setup DeepSeek keys work without browser CORS failures.

**Architecture:** The browser prepares a compressed (and optionally rotated/top-cropped) lab printout photo and sends only the image + pet species through a stateless Cloudflare Worker (`workers/ai-relay`) that verifies the caller's Firebase ID token, live clinic membership, and `aiEnabled === true` before forwarding the caller's BYOK key to an allowlisted provider (`api.deepseek.com` using `deepseek-flash`). The browser strictly validates the JSON extraction (with max 1 schema-repair pass), runs deterministic TypeScript math/plausibility verification against printed reference ranges, and generates an offline, live-updating veterinary dictionary summary for human verification before explicit save.

**Tech Stack:** Next.js 16 static export, React 19, TypeScript 5, Tailwind CSS v4, Cloudflare Workers (TypeScript), Firebase REST Auth/Firestore checks, Node native test runner (`node --test` + `tests/helpers/tsx-harness.mjs`).

**Spec:** [`docs/superpowers/specs/2026-12-25-lab-printout-ai-harness-design.md`](../specs/2026-12-25-lab-printout-ai-harness-design.md)

## Global Constraints

- **No AI diagnosis, treatment recommendations, or autonomous writes.** Every AI output is an editable draft requiring explicit staff confirmation (`Save record`).
- **Offline demo (`demo-clinic`) makes zero network requests.** Demo mode uses only a deterministic fictional fixture.
- **Zero owner PII in prompts.** Never send `ownerName`, `ownerContact`, `ownerEmail`, `ownerAddress`, `patientId`, or clinic name to any AI provider.
- **Zero key custody or logging on Cloudflare.** `workers/ai-relay` stores no keys, uses no Admin SDK, allows only exact `ALLOWED_ORIGINS` + allowlisted provider URLs, caps bodies at `2.5 MB`, times out at `25s`, and logs zero headers/keys/images/prompts.
- **Production v1 freeze invariant.** `scripts/build-static.mjs` (`productionBuildEnv`) MUST force `NEXT_PUBLIC_AI_RELAY_URL: ''` alongside `NEXT_PUBLIC_VETCLOUD_AI_DISABLED: '1'` until separately approved.
- **Firestore 900 KB guard.** New `LabResult` fields are optional and compact; existing records, `normalizeLabPanels`, `DossierLabCard`, and `lib/pdf.ts` remain backward-compatible.
- **Node `24.22.2` toolchain**, `npm run lint -- --max-warnings=1`, and `npx tsc --noEmit` must pass cleanly.

## Review Focus

1. **CBC `%` vs `#` differential key collision:** Printouts listing both `NEU%` and `NEU#` (or `LYM%` and `LYM#`) must keep distinct keys and never overwrite one with the other. *(Pinned in Task 2)*
2. **Relay upstream HTML errors, timeouts, & oversized images (>2.5 MB):** Relay and client must return clean typed errors without logging secrets or wiping existing draft photos/fields. *(Pinned in Tasks 4 & 5)*
3. **Mid-flight cancel / patient switch / clinic switch during a slow vision call:** Late responses from an aborted or superseded request must never populate a different patient's or newly opened draft. *(Pinned in Tasks 5 & 6)*
4. **Protecting manual summary edits during live row sync:** If staff manually edit the summary textarea and then tweak a metric row, the UI must preserve their manual text and offer a `"Refresh summary from rows"` button instead of silently overwriting it. *(Pinned in Task 6)*
5. **Degenerate crop / non-JPEG input on pre-send image prep:** Invalid crop percentages or unreadable files must fail gracefully without clearing the uploaded image or sending an uncropped PII header silently. *(Pinned in Task 6)*

---

## File Structure Map

| File | Action | Responsibility |
| --- | --- | --- |
| `types.ts` | Modify | Add optional `aiSummary`, `aiSource`, `aiReviewed`, `aiFlaggedCount` fields to `LabResult`. |
| `lib/ai.ts` | Modify | Update DeepSeek default model to `deepseek-flash` (vision-capable). |
| `lib/lab-extraction-schema.ts` | Create | Strict JSON schema types, prompt builder, and strict validator for Stage 1 vision output. |
| `lib/lab-verifier.ts` | Create | Stage 2 deterministic alias normalization, range math recomputation, contradiction & decimal anomaly detection. |
| `lib/lab-dictionary.ts` | Create | Curated ~55-analyte veterinary CBC & blood chemistry neutral marker dictionary. |
| `lib/lab-summary.ts` | Create | Stage 3 pure deterministic Option B summary builder + formatted `Record<string, string>` metrics serializer. |
| `workers/ai-relay/src/index.ts` | Create | Stateless Cloudflare Worker BYOK relay (Firebase token + membership + `aiEnabled` check, allowlisted upstream URLs, 2.5 MB cap, zero logging). |
| `workers/ai-relay/wrangler.toml` | Create | Worker configuration template (no secrets, no live deployment target). |
| `workers/ai-relay/README.md` | Create | Activation gates, env vars, and local test commands. |
| `scripts/build-static.mjs` | Modify | Force `NEXT_PUBLIC_AI_RELAY_URL: ''` in `productionBuildEnv`. |
| `lib/lab-ai-client.ts` | Create | Browser Stage 1 orchestrator: `demo-clinic` offline fixture, relay transport, 1-pass schema repair, abort & scope safety. |
| `lib/images.ts` | Modify | Add `prepareLabImageForAI` (optional 90° rotation + top-header percentage crop to base64 JPEG). |
| `components/LabPrintoutAIAssist.tsx` | Create | Self-contained human-in-the-loop AI panel inside `labDraft` (PII notice, rotate/crop, trigger, draft badge, uncertain-row review, live summary + manual edit lock). |
| `components/PatientRecordsView.tsx` | Modify | Mount `LabPrintoutAIAssist` inside `#medical-records` `labDraft` and keep `+ Add Metric Row` optional. |
| `components/PatientDossierActivity.tsx` | Modify | Render saved `lab.aiSummary` + `"AI-assisted readout · Staff verified"` note cleanly on `DossierLabCard`. |
| `tests/lab-extraction-schema.test.mjs` | Create | Unit tests for Task 1. |
| `tests/lab-verifier.test.mjs` | Create | Unit tests for Task 2 (including `%`/`#` collision). |
| `tests/lab-summary.test.mjs` | Create | Unit tests for Task 3 (Option B format + non-diagnostic invariant). |
| `tests/ai-relay.test.mjs` | Create | Security & negative tests for Task 4. |
| `tests/production-build-env.test.mjs` | Modify | Assert `NEXT_PUBLIC_AI_RELAY_URL === ''` in production builds. |
| `tests/lab-ai-client.test.mjs` | Create | Tests for Task 5 (repair pass, demo isolation, abort, HTTP error mapping). |
| `tests/lab-printout-ui.test.mjs` | Create | jsdom/React tests for Task 6 (human-in-the-loop draft states, manual edit protection, crop guard, scope switch). |
| `tests/lab-harness-golden.test.mjs` | Create | 15-case synthetic CBC/chem golden extraction & end-to-end harness accuracy tests. |

---

### Task 1: Shared Lab Types, DeepSeek Vision Default & Strict Extraction Schema

**Files:**
- Modify: `types.ts:29-36`
- Modify: `lib/ai.ts:76-83`
- Create: `lib/lab-extraction-schema.ts`
- Test: `tests/lab-extraction-schema.test.mjs`

**Interfaces:**
- Consumes: `LabResult` in `types.ts`, `AI_PROVIDERS` in `lib/ai.ts`.
- Produces:
  - `ExtractedLabRow`, `LabPanelType`, `LabExtractionResult`
  - `MAX_EXTRACTED_LAB_ROWS = 60`
  - `buildLabExtractionPrompt(species: string, repairProblem?: string): string`
  - `parseLabExtractionPayload(rawText: string): { ok: true; value: LabExtractionResult } | { ok: false; problem: string }`

- [ ] **Step 1: Write the failing tests in `tests/lab-extraction-schema.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { getProvider } = loadSource('../../lib/ai.ts');
const {
  MAX_EXTRACTED_LAB_ROWS,
  buildLabExtractionPrompt,
  parseLabExtractionPayload,
} = loadSource('../../lib/lab-extraction-schema.ts');

test('DeepSeek default provider model is vision-capable deepseek-flash', () => {
  assert.equal(getProvider('deepseek').model, 'deepseek-flash');
});

test('buildLabExtractionPrompt includes species only and forbids diagnosis', () => {
  const prompt = buildLabExtractionPrompt('Canine');
  assert.match(prompt, /Canine/);
  assert.match(prompt, /do not diagnose/i);
  assert.doesNotMatch(prompt, /owner/i);
});

test('parseLabExtractionPayload accepts valid JSON (including fenced JSON) and trims values', () => {
  const raw = '```json\n' + JSON.stringify({
    panelType: 'CBC',
    suggestedPanelName: 'Complete Blood Count (CBC)',
    printedDate: '2026-12-20',
    rows: [{
      code: 'WBC', rawLabel: 'WBC', valueRaw: '22.4', numericValue: 22.4,
      unit: '10^9/L', refLow: 6.0, refHigh: 17.0, refRaw: '6.0-17.0',
      printedFlag: 'H', confidence: 'high',
    }],
    unreadableNotes: ['PLT line partially smudged'],
  }) + '\n```';
  const parsed = parseLabExtractionPayload(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.rows.length, 1);
  assert.equal(parsed.value.rows[0].code, 'WBC');
});

test('parseLabExtractionPayload rejects non-JSON, invalid panelType, >60 rows, and bad confidence', () => {
  assert.equal(parseLabExtractionPayload('not json').ok, false);
  assert.equal(parseLabExtractionPayload(JSON.stringify({ panelType: 'MRI', rows: [], unreadableNotes: [] })).ok, false);
  const tooMany = Array.from({ length: MAX_EXTRACTED_LAB_ROWS + 1 }, (_, i) => ({
    code: `M${i}`, valueRaw: '1', numericValue: 1, unit: '', refLow: null, refHigh: null, printedFlag: null, confidence: 'high',
  }));
  assert.equal(parseLabExtractionPayload(JSON.stringify({
    panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, rows: tooMany, unreadableNotes: [],
  })).ok, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab-extraction-schema.test.mjs`  
Expected: FAIL (`lib/lab-extraction-schema.ts` not found, DeepSeek model still `deepseek-chat`).

- [ ] **Step 3: Implement `types.ts`, `lib/ai.ts`, and `lib/lab-extraction-schema.ts`**
  - In `types.ts`, add optional `aiSummary?: string`, `aiSource?: 'deepseek' | 'other-byok' | 'demo'`, `aiReviewed?: boolean`, `aiFlaggedCount?: number` to `LabResult`.
  - In `lib/ai.ts`, change DeepSeek's default `model` from `'deepseek-chat'` to `'deepseek-flash'`.
  - In `lib/lab-extraction-schema.ts`, export the exact types, `MAX_EXTRACTED_LAB_ROWS = 60`, `buildLabExtractionPrompt(species, repairProblem)` (strict JSON-only instruction, extract exact printed values/ranges/flags, list unclear regions in `unreadableNotes`, explicitly forbid diagnosis or guessing unreadable digits), and `parseLabExtractionPayload(rawText)` (strips optional markdown json fence, enforces bounded string lengths, validates `panelType`, `confidence`, `printedFlag`, finite numeric values or `null`, and row count `<= 60`).

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/lab-extraction-schema.test.mjs tests/lab-values.test.mjs tests/ai-model-discovery.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add types.ts lib/ai.ts lib/lab-extraction-schema.ts tests/lab-extraction-schema.test.mjs
git commit -m "feat(ai): add lab printout extraction schema and deepseek-flash default"
```

---

### Task 2: Deterministic Math & Plausibility Verifier

**Files:**
- Create: `lib/lab-verifier.ts`
- Test: `tests/lab-verifier.test.mjs`

**Interfaces:**
- Consumes: `ExtractedLabRow`, `LabExtractionResult` from `lib/lab-extraction-schema.ts`.
- Produces:
  - `VerifiedFlag = 'H' | 'L' | 'N' | 'unknown'`
  - `VerifiedLabRow` (extends `ExtractedLabRow` with `canonicalCode: string`, `displayKey: string`, `computedFlag: VerifiedFlag`, `effectiveFlag: VerifiedFlag`, `needsReview: boolean`, `reviewReasons: string[]`)
  - `VerifiedLabExtraction = Omit<LabExtractionResult, 'rows'> & { rows: VerifiedLabRow[]; flaggedCount: number; reviewCount: number }`
  - `normalizeAnalyteCode(rawCode: string, unit?: string): { canonicalCode: string; displayKey: string }`
  - `verifyLabExtraction(extracted: LabExtractionResult): VerifiedLabExtraction`

- [ ] **Step 1: Write the failing tests in `tests/lab-verifier.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { normalizeAnalyteCode, verifyLabExtraction } = loadSource('../../lib/lab-verifier.ts');

test('normalizes common veterinary aliases while preserving % vs # differentials (Review Focus #1)', () => {
  assert.equal(normalizeAnalyteCode('SGPT').canonicalCode, 'ALT');
  assert.equal(normalizeAnalyteCode('PCV').canonicalCode, 'HCT');
  assert.equal(normalizeAnalyteCode('NEU', '%').displayKey, 'NEU%');
  assert.equal(normalizeAnalyteCode('NEU', '10^9/L').displayKey, 'NEU#');
  assert.notEqual(normalizeAnalyteCode('NEU', '%').displayKey, normalizeAnalyteCode('NEU', '10^9/L').displayKey);
});

test('recomputes H/L/N mathematically and flags printed-vs-computed contradictions', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: [],
    rows: [
      { code: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' },
      { code: 'RBC', valueRaw: '7.0', numericValue: 7.0, unit: '10^12/L', refLow: 5.5, refHigh: 8.5, printedFlag: 'H', confidence: 'high' },
      { code: 'PLT', valueRaw: '180', numericValue: 180, unit: '10^9/L', refLow: 200, refHigh: 500, printedFlag: 'L', confidence: 'low' },
    ],
  });
  assert.equal(result.rows[0].effectiveFlag, 'H');
  assert.equal(result.rows[0].needsReview, false);
  // Contradiction: 7.0 is inside 5.5-8.5, but slip/OCR said 'H'
  assert.equal(result.rows[1].computedFlag, 'N');
  assert.equal(result.rows[1].needsReview, true);
  assert.match(result.rows[1].reviewReasons.join(' '), /flag mismatch/i);
  // Low confidence always requires manual check
  assert.equal(result.rows[2].needsReview, true);
});

test('flags decimal / order-of-magnitude anomalies even if printedFlag is N', () => {
  const result = verifyLabExtraction({
    panelType: 'Blood Chemistry', suggestedPanelName: 'Chem', printedDate: null, unreadableNotes: [],
    rows: [
      { code: 'BUN', valueRaw: '1450', numericValue: 1450, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'N', confidence: 'high' },
    ],
  });
  assert.equal(result.rows[0].needsReview, true);
  assert.match(result.rows[0].reviewReasons.join(' '), /decimal|range|mismatch/i);
});

test('deduplicates repeated same-code rows with distinct suffixes instead of overwriting', () => {
  const result = verifyLabExtraction({
    panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: [],
    rows: [
      { code: 'NEU', valueRaw: '72', numericValue: 72, unit: '%', refLow: 60, refHigh: 77, printedFlag: 'N', confidence: 'high' },
      { code: 'NEU', valueRaw: '16.1', numericValue: 16.1, unit: '10^9/L', refLow: 3.0, refHigh: 11.5, printedFlag: 'H', confidence: 'high' },
    ],
  });
  assert.deepEqual(result.rows.map(r => r.displayKey), ['NEU%', 'NEU#']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab-verifier.test.mjs`  
Expected: FAIL (`lib/lab-verifier.ts` not found).

- [ ] **Step 3: Implement `lib/lab-verifier.ts`**
  - Map veterinary aliases (`PCV→HCT`, `SGPT→ALT`, `SGOT→AST`, `ALKP→ALP`, `CRE→CREA`, `UREA→BUN`, `LEU→WBC`, `THR→PLT`, `BG→GLU`, `LYMPH→LYM`, `NEUT→NEU`, `EOSIN→EOS`).
  - Differentiate `%` vs `#` differentials (`NEU`, `LYM`, `MONO`, `EOS`, `BASO`) using either existing suffix or `unit === '%'`. If two rows still collide on `displayKey`, suffix `#2`, `#3` and mark both `needsReview = true`.
  - Compute `computedFlag` whenever `numericValue`, `refLow`, `refHigh` are finite numbers with `refLow <= refHigh`. Flag contradictions, >10× or <0.1× scale anomalies, missing ranges, or `confidence !== 'high'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/lab-verifier.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/lab-verifier.ts tests/lab-verifier.test.mjs
git commit -m "feat(ai): add deterministic lab math verifier and alias normalizer"
```

---

### Task 3: Curated Veterinary Dictionary & Deterministic Summary Builder

**Files:**
- Create: `lib/lab-dictionary.ts`
- Create: `lib/lab-summary.ts`
- Test: `tests/lab-summary.test.mjs`

**Interfaces:**
- Consumes: `VerifiedLabExtraction`, `VerifiedLabRow` from `lib/lab-verifier.ts`.
- Produces:
  - `AnalyteInfo = { code: string; label: string; group: string; neutralContext: string }`
  - `lookupAnalyteInfo(canonicalCode: string): AnalyteInfo | null`
  - `formatMetricCell(row: VerifiedLabRow): string`
  - `buildMetricsMap(rows: readonly VerifiedLabRow[]): Record<string, string>`
  - `buildLabSummary(verified: VerifiedLabExtraction): string`
  - `rebuildSummaryFromMetrics(panelName: string, metrics: Record<string, string>, unreadableNotes?: readonly string[]): string`

- [ ] **Step 1: Write the failing tests in `tests/lab-summary.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { verifyLabExtraction } = loadSource('../../lib/lab-verifier.ts');
const { lookupAnalyteInfo } = loadSource('../../lib/lab-dictionary.ts');
const { buildLabSummary, buildMetricsMap, rebuildSummaryFromMetrics } = loadSource('../../lib/lab-summary.ts');

test('dictionary returns neutral non-diagnostic marker labels for CBC and Chemistry analytes', () => {
  const bun = lookupAnalyteInfo('BUN');
  assert.ok(bun);
  assert.match(bun.neutralContext, /kidney/i);
  assert.doesNotMatch(bun.neutralContext, /diagnos|treat|disease|failure|prescrib/i);
});

test('buildLabSummary outputs flagged values with context, normal count, unclear callouts, and mandatory footer', () => {
  const verified = verifyLabExtraction({
    panelType: 'Blood Chemistry',
    suggestedPanelName: 'Blood Chemistry Panel',
    printedDate: '2026-12-20',
    unreadableNotes: ['Bottom right lipase value cut off'],
    rows: [
      { code: 'BUN', valueRaw: '42', numericValue: 42, unit: 'mg/dL', refLow: 7, refHigh: 27, printedFlag: 'H', confidence: 'high' },
      { code: 'GLU', valueRaw: '95', numericValue: 95, unit: 'mg/dL', refLow: 70, refHigh: 143, printedFlag: 'N', confidence: 'high' },
      { code: 'ALT', valueRaw: '68', numericValue: 68, unit: 'U/L', refLow: 10, refHigh: 125, printedFlag: 'N', confidence: 'low' },
      { code: 'XYZ', valueRaw: '99', numericValue: 99, unit: 'U', refLow: 10, refHigh: 50, printedFlag: 'H', confidence: 'high' },
    ],
  });
  const summary = buildLabSummary(verified);
  assert.match(summary, /BUN: 42 mg\/dL.*High.*kidney/i);
  assert.match(summary, /XYZ: 99 U.*High/i);
  assert.match(summary, /Within printed range:/i);
  assert.match(summary, /Needs manual check:/i);
  assert.match(summary, /ALT.*check photo/i);
  assert.match(summary, /Bottom right lipase value cut off/);
  assert.match(summary, /Not a diagnosis or treatment recommendation\. Vet review required\./);
});

test('buildMetricsMap and rebuildSummaryFromMetrics keep edits live-synced offline', () => {
  const verified = verifyLabExtraction({
    panelType: 'CBC', suggestedPanelName: 'CBC', printedDate: null, unreadableNotes: [],
    rows: [{ code: 'WBC', valueRaw: '22.4', numericValue: 22.4, unit: '10^9/L', refLow: 6, refHigh: 17, printedFlag: 'H', confidence: 'high' }],
  });
  const metrics = buildMetricsMap(verified.rows);
  assert.match(metrics.WBC, /22\.4.*High/);
  const updated = rebuildSummaryFromMetrics('CBC', { ...metrics, WBC: '10.2 10^9/L (Ref 6–17) [Normal]' });
  assert.doesNotMatch(updated, /Flagged.*WBC/);
  assert.match(updated, /Within printed range:.*WBC/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab-summary.test.mjs`  
Expected: FAIL (`lib/lab-dictionary.ts` / `lib/lab-summary.ts` not found).

- [ ] **Step 3: Implement `lib/lab-dictionary.ts` and `lib/lab-summary.ts`**
  - Populate `lib/lab-dictionary.ts` with ~55 standard veterinary CBC & blood chemistry codes (`WBC`, `NEU`, `LYM`, `MONO`, `EOS`, `BASO`, `RBC`, `HGB`, `HCT`, `MCV`, `MCH`, `MCHC`, `RDW`, `PLT`, `MPV`, `RETIC`, `BUN`, `CREA`, `SDMA`, `PHOS`, `ALT`, `AST`, `ALP`, `GGT`, `TBIL`, `CHOL`, `GLU`, `TP`, `ALB`, `GLOB`, `A/G`, `AMY`, `LIPA`, `CA`, `NA`, `K`, `CL`, `NA/K`, `CK`, `TRIG`, `MG`, `LDH`, `LAC`, `NH3`, `T4`). Every `neutralContext` string is strictly descriptive/anatomical (never diagnostic).
  - Implement `formatMetricCell`, `buildMetricsMap`, `buildLabSummary`, and `rebuildSummaryFromMetrics` (re-parses `[High]`/`[Low]`/`[Normal]`/`⚠` or numeric `(Ref low–high)` in edited metric strings so manual edits refresh the summary immediately offline).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/lab-summary.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/lab-dictionary.ts lib/lab-summary.ts tests/lab-summary.test.mjs
git commit -m "feat(ai): add curated vet analyte dictionary and deterministic summary builder"
```

---

### Task 4: Stateless Cloudflare Worker BYOK Relay (`workers/ai-relay`) & Production Build Lock

**Files:**
- Create: `workers/ai-relay/src/index.ts`
- Create: `workers/ai-relay/wrangler.toml`
- Create: `workers/ai-relay/README.md`
- Modify: `scripts/build-static.mjs:18-30`
- Test: `tests/ai-relay.test.mjs`
- Modify: `tests/production-build-env.test.mjs`

**Interfaces:**
- Consumes: `normalizeClinicRole` from `lib/clinic-role.ts`, `assistantResourceId` pattern from `lib/assistant-tools.ts`.
- Produces:
  - `AI_RELAY_PROVIDERS` allowlist map (`deepseek`, `openai`, `openrouter`, `groq`, `mistral`, `gemini`)
  - `AI_RELAY_BODY_LIMIT_BYTES = 2_621_440` (2.5 MiB)
  - `handleAIRelay(request: Request, env: RelayEnv, fetcher?: Transport): Promise<Response>`
  - `POST /v1/chat` request envelope: `{ clinicId: string, provider: RelayProviderId, model: string, body: Record<string, unknown> }` with headers `Authorization: Bearer <Firebase ID Token>` and `X-AI-Provider-Key: <BYOK key>`.

- [ ] **Step 1: Write the failing tests in `tests/ai-relay.test.mjs` and extend `tests/production-build-env.test.mjs`**
  - Test exact `ALLOWED_ORIGINS` enforcement (`403` on missing or mismatched origin; `204` on `OPTIONS` preflight allowing `Authorization, Content-Type, X-AI-Provider-Key`).
  - Test missing/malformed Firebase token → `403`.
  - Test Firestore REST member check failure or `aiEnabled !== true` → `403` (upstream provider never called).
  - Test disallowed provider / custom URL attempt → `400` (SSRF blocked).
  - Test body > 2.5 MiB → `413` (`payload-too-large`) (**Review Focus #2**).
  - Test valid DeepSeek request forwards `Authorization: Bearer <X-AI-Provider-Key>` to exact `https://api.deepseek.com/v1/chat/completions`, strips Firebase token, returns `200` with `Cache-Control: no-store`.
  - Test upstream `429`, `401`, `502` HTML error page maps cleanly to typed JSON error without echoing the API key (**Review Focus #2**).
  - In `tests/production-build-env.test.mjs`, assert `productionBuildEnv(...)` sets `NEXT_PUBLIC_AI_RELAY_URL: ''`.

- [ ] **Step 2: Run tests to verify failure**

Run: `node --test tests/ai-relay.test.mjs tests/production-build-env.test.mjs`  
Expected: FAIL (`workers/ai-relay/src/index.ts` not found; `NEXT_PUBLIC_AI_RELAY_URL` not cleared).

- [ ] **Step 3: Implement `workers/ai-relay/` and update `scripts/build-static.mjs`**
  - Mirror `workers/assistant-tools/src/index.ts`: stream-read body with 2.5 MiB cap (`413` if exceeded), parse JWT `sub`/`aud`/`iss`, verify live `clinics/{clinicId}/members/{uid}` + `clinics/{clinicId}?mask.fieldPaths=aiEnabled` via Firestore REST API using caller's own Firebase ID token, forward to hardcoded upstream URL for `provider` (for Gemini, append `/models/${encodeURIComponent(model)}:generateContent` and send `x-goog-api-key`), timeout at `25_000 ms`, `redirect: 'error'`, zero `console.log` calls anywhere.
  - Add `NEXT_PUBLIC_AI_RELAY_URL: ''` to `productionBuildEnv` in `scripts/build-static.mjs`.
  - Add `wrangler.toml` (template vars only, no deploy target) and `README.md` noting owner approval gates from `docs/maintenance/production.md`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/ai-relay.test.mjs tests/production-build-env.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add workers/ai-relay/ scripts/build-static.mjs tests/ai-relay.test.mjs tests/production-build-env.test.mjs
git commit -m "feat(ai): add stateless BYOK Cloudflare Worker relay and lock production build env"
```

---

### Task 5: Browser Lab Extraction Orchestrator & Relay Client

**Files:**
- Create: `lib/lab-ai-client.ts`
- Test: `tests/lab-ai-client.test.mjs`

**Interfaces:**
- Consumes: `loadAIConfig`, `getProvider` (`lib/ai.ts`), `buildLabExtractionPrompt`, `parseLabExtractionPayload` (`lib/lab-extraction-schema.ts`), `verifyLabExtraction` (`lib/lab-verifier.ts`), `buildLabSummary`, `buildMetricsMap` (`lib/lab-summary.ts`).
- Produces:
  - `LabAIExtractInput = { clinicId: string; species: string; imageBase64: string; mimeType: string; getIdToken: () => Promise<string>; signal: AbortSignal; relayUrl?: string; fetcher?: typeof fetch }`
  - `LabAIExtractOutcome = { kind: 'ok'; verified: VerifiedLabExtraction; metrics: Record<string, string>; summary: string; source: 'deepseek' | 'other-byok' | 'demo' } | { kind: 'error'; code: 'not-configured' | 'offline' | 'access-denied' | 'rate-limit' | 'bad-key' | 'timeout' | 'invalid-output' | 'network'; message: string }`
  - `DEMO_LAB_EXTRACTION`: deterministic offline fixture for `demo-clinic`
  - `extractLabPrintoutWithAI(input: LabAIExtractInput): Promise<LabAIExtractOutcome>`

- [ ] **Step 1: Write the failing tests in `tests/lab-ai-client.test.mjs`**
  - Test `clinicId === 'demo-clinic'` returns `DEMO_LAB_EXTRACTION` with **0 calls** to `fetcher` and `getIdToken`.
  - Test DeepSeek BYOK routes through `relayUrl` (`/v1/chat`) with `Authorization: Bearer <token>` and `X-AI-Provider-Key: <apiKey>`, never sending owner PII.
  - Test Ollama bypasses `relayUrl` and sends directly to `http://localhost:11434/v1/chat/completions`.
  - Test schema-invalid first response triggers **exactly 1** repair call and succeeds when the repair call returns valid JSON; if the repair also fails, returns `{ kind: 'error', code: 'invalid-output' }`.
  - Test `signal.abort()` mid-flight stops immediately without issuing a repair call (**Review Focus #3**).
  - Test relay `401`/`403`/`413`/`429`/`504` responses map to clean, actionable user messages without leaking the API key (**Review Focus #2**).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab-ai-client.test.mjs`  
Expected: FAIL (`lib/lab-ai-client.ts` not found).

- [ ] **Step 3: Implement `lib/lab-ai-client.ts`**
  - Short-circuit `demo-clinic` immediately before touching `localStorage`, auth, or `fetch`.
  - Reject `'custom'` endpoints or missing keys with `{ kind: 'error', code: 'not-configured' }`.
  - Route cloud providers via `${relayUrl}/v1/chat` when `relayUrl` is configured (falling back to direct browser call only for non-DeepSeek providers if no relay is configured, and returning a clear setup message if DeepSeek lacks a relay URL and hits a CORS/network failure).
  - Enforce 25s combined timeout with caller's `AbortSignal`, parse via `parseLabExtractionPayload`, allow max 1 repair call, then run `verifyLabExtraction`, `buildMetricsMap`, and `buildLabSummary`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/lab-ai-client.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/lab-ai-client.ts tests/lab-ai-client.test.mjs
git commit -m "feat(ai): add browser lab printout orchestrator with 1-pass repair and demo isolation"
```

---

### Task 6: Image Pre-Send Prep & Human-in-the-Loop UI in Medical Details

**Files:**
- Modify: `lib/images.ts`
- Create: `components/LabPrintoutAIAssist.tsx`
- Modify: `components/PatientRecordsView.tsx:503-575, 1366-1525`
- Modify: `components/PatientDossierActivity.tsx:49-105`
- Test: `tests/lab-printout-ui.test.mjs`

**Interfaces:**
- Consumes: `extractLabPrintoutWithAI` (`lib/lab-ai-client.ts`), `rebuildSummaryFromMetrics` (`lib/lab-summary.ts`), `loadAIConfig` (`lib/ai.ts`).
- Produces:
  - `prepareLabImageForAI(source: File | Blob, options?: { rotateDegrees?: 0 | 90 | 180 | 270; cropTopPercent?: number }): Promise<{ base64: string; mimeType: 'image/jpeg'; bytes: number }>` in `lib/images.ts`
  - `<LabPrintoutAIAssist ... />` component rendered inside `#medical-records` `labDraft`.

- [ ] **Step 1: Write the failing tests in `tests/lab-printout-ui.test.mjs`**
  - Test `prepareLabImageForAI` rejects invalid `cropTopPercent` (`< 0` or `>= 50`) cleanly without throwing unhandled errors (**Review Focus #5**).
  - Test UI stays hidden/quiet when `aiEnabled === false` or no BYOK config saved (standard manual `+ Add Metric Row` flow untouched).
  - Test when `aiEnabled === true` + photo attached + key saved: shows privacy disclosure (`"Owner contact details are not sent"`) and `"Read printout with AI"` button.
  - Test running extraction populates `AI Draft — verify before saving` badge, puts `⚠ Check photo` rows at top, fills panel name/date only if default/empty, and **does not call `onSave` automatically**.
  - Test manual summary edit protection: editing the summary textarea and then editing a metric row preserves the manual summary text and renders `"Refresh summary from rows"` (**Review Focus #4**).
  - Test closing/canceling `labDraft` or switching `patientId` mid-request aborts the `AbortController` and ignores late results (**Review Focus #3**).
  - Test `DossierLabCard` renders `lab.aiSummary` cleanly with `"AI-assisted readout · Staff verified"` when present.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab-printout-ui.test.mjs`  
Expected: FAIL (`LabPrintoutAIAssist.tsx` not found).

- [ ] **Step 3: Implement `prepareLabImageForAI`, `LabPrintoutAIAssist.tsx`, and wire into `PatientRecordsView.tsx` & `PatientDossierActivity.tsx`**
  - Keep the local `File`/`Blob` in a ref on `labDraft` (cleared on cancel/save/patient switch) so pre-send rotate (90° increments) and top-header PII crop (`0%`, `10%`, `15%`, `20%`) work client-side before sending to AI — and if editing an already-saved R2 image, allow reading via the existing signed image URL only after user clicks the button.
  - Keep `+ Add Metric Row` optional inside a clean collapsible/always-accessible Analyte Rows block (with flagged & `⚠ Check photo` rows ordered first).
  - Set `aiReviewed: true` when staff explicitly click **`Save record`**.
  - Never clear the uploaded image or existing manual edits when an AI error occurs.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/lab-printout-ui.test.mjs tests/lab-values.test.mjs tests/unsaved-drafts.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/images.ts components/LabPrintoutAIAssist.tsx components/PatientRecordsView.tsx components/PatientDossierActivity.tsx tests/lab-printout-ui.test.mjs
git commit -m "feat(ui): add human-in-the-loop lab printout AI assist in Medical Details"
```

---

### Task 7: Golden Synthetic CBC/Chem Fixture Suite, PDF Check & Full Verification

**Files:**
- Create: `tests/lab-harness-golden.test.mjs`
- Modify: `tests/patient-pdf.test.mjs` (verify PDF renders `LabResult` with `aiSummary` / formatted `metrics` cleanly without overflow)
- Modify: `package.json` (add `"test:lab-ai"` script running Tasks 1–7 tests)

**Interfaces:**
- Consumes: `parseLabExtractionPayload`, `verifyLabExtraction`, `buildMetricsMap`, `buildLabSummary`, `extractLabPrintoutWithAI`.
- Produces: Repeatable golden accuracy regression suite (`npm run test:lab-ai`).

- [ ] **Step 1: Write the 15-case golden fixture suite in `tests/lab-harness-golden.test.mjs`**
  - Cover synthetic scenarios:
    1. Clean canine CBC (all normal)
    2. Canine CBC with leukocytosis + thrombocytopenia (High WBC, High NEU#, Low PLT)
    3. CBC with both `NEU%`/`NEU#` and `LYM%`/`LYM#` rows
    4. Feline blood chemistry with elevated BUN/CREA/PHOS
    5. Blood chemistry with legacy alias labels (`SGPT`, `SGOT`, `ALKP`, `PCV`, `UREA`, `CRE`)
    6. Slip with OCR flag contradiction (`printedFlag: 'H'` on in-range value)
    7. Slip with missing-decimal anomaly (`1450` on `7–27` range)
    8. Blurry/glare slip with `confidence: 'low'` rows + `unreadableNotes`
    9. Slip missing reference ranges (values present, `refLow`/`refHigh` null)
    10. Mixed CBC + Chemistry combined printout
    11. Urinalysis / non-CBC slip with qualitative values (`"2+"`, `"Negative"`)
    12. Completely unreadable / dark photo (`panelType: 'Unreadable'`, `rows: []`)
    13. Unknown/custom analyzer parameter code (`XYZ`) above range
    14. Zero diagnostic/treatment wording assertion across all 14 outputs (regex ban on `diagnos`, `prescrib`, `dosage`, `recommend.*treat`, `parvo`, `distemper`, `renal failure`, `antibiotic`)
    15. End-to-end size check: serialized `LabResult` with 25 extracted rows + `aiSummary` stays under `8 KB` (well within `MAX_PATIENT_DOC_BYTES = 900 KB`).

- [ ] **Step 2: Run the golden suite and PDF check**

Run: `node --test tests/lab-harness-golden.test.mjs tests/patient-pdf.test.mjs`  
Expected: PASS.

- [ ] **Step 3: Add `"test:lab-ai"` to `package.json` and run full verification gate**

Run:
```sh
npm run test:lab-ai
npm run lint -- --max-warnings=1
npx tsc --noEmit
npm run test:production
npm run build
```
Expected: All pass with 0 TypeScript errors and ≤1 lint warning.

- [ ] **Step 4: Commit**

```bash
git add tests/lab-harness-golden.test.mjs tests/patient-pdf.test.mjs package.json
git commit -m "test(ai): add 15-case golden lab printout harness suite and PDF checks"
```

---

## Live Rollout Checklist (Owner Approval Required Before Activation)

Per [`docs/maintenance/production.md`](../../maintenance/production.md#owner-approval-gates), merging code does **not** activate AI in production:
1. Deploy `workers/ai-relay` to Cloudflare with exact `FIREBASE_PROJECT_ID` and exact `ALLOWED_ORIGINS` for isolated staging first.
2. Test live with **fictional patient records + real anonymized/test CBC photos** using your DeepSeek key in Clinic Setup (confirming CORS pass, `deepseek-flash` extraction quality, and `aiEnabled: false` denial).
3. Only after v1 production cutover and separate written owner approval, bind `NEXT_PUBLIC_AI_RELAY_URL` and lift the production AI lock.
