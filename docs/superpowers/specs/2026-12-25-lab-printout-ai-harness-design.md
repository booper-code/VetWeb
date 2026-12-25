# VetCloudPro AI Roadmap & Lab Printout Harness Design

**Status:** Approved Design (No production code written; v1 freeze untouched)  
**Date:** 2026-12-25  
**Approved Direction:** Option 2 (Hybrid Verified Lab Harness) + Path A (Stateless Cloudflare Worker BYOK Relay)

> **Hard Non-Negotiables Maintained Throughout:**
> - **No AI diagnosis, treatment recommendations, or autonomous writes.** Every AI output is an editable draft requiring explicit human review and confirmation (`Save record`).
> - **Authorization boundary stays server-enforced.** Firestore rules + live `clinics/{clinicId}/members/{uid}` and `aiEnabled === true` checks gate every call.
> - **Offline demo (`demo-clinic`) makes zero network calls.**
> - **Low, predictable cost.** Clinic-supplied BYOK key (DeepSeek) + stateless Cloudflare Worker on the free tier. No new paid backend or SSR runtime.

---

## 1. Intent & Scope

Busy veterinary clinics frequently upload phone photos of in-house **CBC and blood chemistry machine printouts** (thermal or paper slips containing 15–25+ analytes with units and reference ranges). Typing every analyte manually via `+ Add Metric Row` inside **Patient Dossier → Medical Details → Clinical records and pictures** (`#medical-records` in [`components/PatientRecordsView.tsx`](../../../components/PatientRecordsView.tsx)) is slow and error-prone.

### Goals (Phase 1)
- Make AI immediately useful **only** where the bottleneck hurts most: reading uploaded CBC/blood-chemistry machine printout photos inside the lab record editor.
- Keep `+ Add Metric Row` optional so staff can add, edit, or skip manual rows freely.
- Automatically populate editable analyte rows **and** produce a clear, non-diagnostic plain-language summary highlighting flagged High/Low values (with neutral marker context) and calling out blurry/unclear parts to verify manually.
- Use the clinic's **DeepSeek API key** saved via existing Clinic Setup BYOK ([`components/AIProviderSettings.tsx`](../../../components/AIProviderSettings.tsx)), without hitting browser CORS failures.

### Non-Goals & Anti-Goals
- **Non-goals for Phase 1:** Clinical SOAP note generation, appointment scheduling assistant, X-ray/ultrasound interpretation, automatic billing/stock/visit creation, or PDF uploads (R2 image worker accepts JPEG/PNG/WebP only).
- **Anti-goals (failure even if technically working):**
  - Silent misreads (e.g., dropped decimal `145` vs `14.5` or wrong High/Low flag) presented with false confidence.
  - Diagnostic or prescriptive phrasing (e.g., *"suggests parvovirus"*, *"start antibiotics"*).
  - Sending owner PII (`ownerName`, phone, email, address) in AI prompts.
  - Bloating `patients/{patientId}` past `MAX_PATIENT_DOC_BYTES` (900 KB).
  - Storing or logging the clinic's DeepSeek API key or patient images on Cloudflare.

---

## 2. Approaches Considered

| Decision Area | Options Considered | Trade-off Summary | Selection |
| --- | --- | --- | --- |
| **Extraction & Summary Harness** | **Option 1:** Vision Extract → Local Math Check → Constrained 2nd AI Summary Call | Natural prose for unusual reports, but 2 API calls/photo and must re-call API after manual row edits. | Deferred to Phase 2 (optional) |
| | **Option 2:** Vision Extract → Local Math Check → Curated Local Vet Dictionary Summary | **1 API call/photo**, zero chance of summary hallucinating a diagnosis or contradicting numbers, **live-updates offline** when staff edit any row. | **Selected** |
| | **Option 3:** Single-pass Vision Prompt (metrics + summary in one shot) | Simplest code, but weak accuracy on 20-row thermal slips and no math check between OCR and summary. | Rejected |
| **DeepSeek BYOK Transport** | **Path A:** Stateless Cloudflare Worker BYOK Relay | Solves `api.deepseek.com` browser CORS cleanly, enforces live Firebase membership + `aiEnabled`, zero stored keys, runs on Cloudflare free tier. | **Selected** |
| | **Path B:** Direct browser `fetch()` only | No new Worker, but `api.deepseek.com` typically rejects browser CORS, forcing a provider switch. | Rejected |

---

## 3. Architecture: Hybrid Verified Lab Harness (Option 2)

```mermaid
flowchart TD
    A["Staff uploads lab printout photo<br/>(Medical Details -> Add / Edit record)"] --> B["Stage 0: Client Guard & Prep<br/>• Block if demo-clinic, offline, or aiEnabled=false<br/>• Optional rotate & PII header crop<br/>• Compress via DOCUMENT_IMAGE_OPTIONS (1600px JPEG)<br/>• Strip all owner PII (send image + species only)"]
    B --> C["Stage 1: Structured Vision Extract<br/>via Stateless BYOK Relay -> DeepSeek (deepseek-flash)<br/>• Strict JSON schema (rows + confidence + unreadableNotes)<br/>• Max 1 automatic schema-repair pass"]
    C --> D["Stage 2: Deterministic Math & Plausibility Verifier<br/>(Local TypeScript — zero LLM trust)<br/>• Normalize vet analyte aliases (e.g. PCV/HCT, SGPT/ALT)<br/>• Recompute H/L/N mathematically from [refLow, refHigh]<br/>• Catch flag contradictions, decimal anomalies, % vs # collisions"]
    D --> E["Stage 3: Deterministic Vet Dictionary Summary<br/>(Pure TypeScript — runs offline & live on every edit)<br/>• Group Flagged (High/Low) + neutral marker label<br/>• Count Within-Range parameters<br/>• Surface Needs-Manual-Check & unreadable lines<br/>• Append mandatory non-diagnostic footer"]
    E --> F["Human-in-the-Loop Draft Editor<br/>• AI Draft badge + uncertain rows pinned with ⚠ Check photo<br/>• Staff edits rows/summary freely (summary updates live)<br/>• Nothing persisted until explicit 'Save record'"]
```

### Stage 0 — Client Pre-Check, Privacy & Image Prep
- **Hard gates before any network call:**
  1. `clinicId !== 'demo-clinic'` (demo stays 100% offline with a deterministic fictional preview button).
  2. `online === true` and clinic flag `aiEnabled === true`.
  3. Valid BYOK configuration saved in `localStorage` via [`components/AIProviderSettings.tsx`](../../../components/AIProviderSettings.tsx).
- **Pre-send PII minimization:**
  - The text prompt includes **only** `species` (e.g., `Canine`, `Feline`, or `Unknown`) and the extraction instructions. `patient.ownerName`, `ownerContact`, `ownerEmail`, `ownerAddress`, `patientId`, and clinic name are **never** sent.
  - Because printed lab slips often have an owner's name in the top header, the draft editor offers a quick **Rotate 90° / Crop top header** step before sending (re-encoded on canvas via `DOCUMENT_IMAGE_OPTIONS`, max 1600px JPEG, typically 180–400 KB).
  - A concise inline notice appears directly above the trigger button: *"Sends only this lab image and pet species to your configured AI provider. Owner contact details are not sent."*

### Stage 1 — Structured Vision Extraction (`deepseek-flash`)
- Update the DeepSeek default model in [`lib/ai.ts`](../../../lib/ai.ts) from `deepseek-chat` to **`deepseek-flash`** (multimodal vision model on `api.deepseek.com`), while keeping model discovery and manual model ID override in Clinic Setup.
- Request OpenAI-compatible `chat/completions` with `response_format: { type: 'json_object' }` and a strict extraction schema (bounded to max 60 rows):

```ts
export type ExtractedLabRow = {
  code: string;               // e.g. "WBC", "NEU%", "NEU#", "BUN"
  rawLabel?: string;          // printed label as seen on slip
  valueRaw: string;           // exact text printed, e.g. "22.4" or "<0.5"
  numericValue: number | null;
  unit: string;               // e.g. "10^9/L", "mg/dL", "%"
  refLow: number | null;
  refHigh: number | null;
  refRaw?: string;            // e.g. "6.0 - 17.0"
  printedFlag: 'H' | 'L' | 'N' | null;
  confidence: 'high' | 'medium' | 'low';
  note?: string;              // e.g. "slightly smudged digit"
};

export type LabExtractionResult = {
  panelType: 'CBC' | 'Blood Chemistry' | 'Mixed' | 'Urinalysis' | 'Other' | 'Unreadable';
  suggestedPanelName: string;
  printedDate: string | null; // YYYY-MM-DD or MM/DD/YYYY as printed; null if unreadable
  rows: ExtractedLabRow[];
  unreadableNotes: string[];  // explicit glare, crop, blur, or missing columns
};
```

- **Strict validation + 1-pass repair:** Modeled on `planWorkspaceClinicQuery` in [`lib/workspace-ai.ts`](../../../lib/workspace-ai.ts). If the first response fails JSON parsing or schema checks, send at most **one** fixed repair prompt (never echoing unvalidated prose). Abortable via `AbortController` with a 25-second timeout.

### Stage 2 — Deterministic Local Math & Plausibility Verifier
Never trust the model's High/Low flag blindly. A pure TypeScript module (`lib/lab-verifier.ts`) inspects every extracted row:
1. **Alias normalization & collision protection:**
   - Standardizes aliases (`PCV` → `HCT`, `SGPT` → `ALT`, `SGOT` → `AST`, `ALKP` → `ALP`, `CRE` → `CREA`, `UREA` → `BUN`, `LEU` → `WBC`, `THR` → `PLT`) while preserving `%` vs `#` differentials (`NEU%` vs `NEU#`, `LYM%` vs `LYM#`) so rows never overwrite each other.
2. **Independent range math:**
   - Whenever `numericValue`, `refLow`, and `refHigh` are finite numbers (`refLow <= refHigh`):
     - `numericValue > refHigh` → `computedFlag = 'H'`
     - `numericValue < refLow` → `computedFlag = 'L'`
     - otherwise → `computedFlag = 'N'`
3. **Automatic `needsReview` triggers (pinned with `⚠ Check photo`):**
   - `confidence !== 'high'`
   - **Flag contradiction:** `printedFlag` exists and disagrees with `computedFlag` (e.g., slip printed `H` but extracted number falls inside range — strong signal of an OCR digit/decimal error).
   - **Decimal / scale anomaly:** `numericValue` is >10× `refHigh` or <0.1× `refLow` when `printedFlag === 'N'`, or `numericValue <= 0` for non-zero physiological counts.
   - Missing value or unparseable range text.

### Stage 3 — Deterministic Curated Veterinary Dictionary Summary
A pure TypeScript builder (`lib/lab-summary.ts`) generates the **Option B** summary from the verified rows — with zero second LLM call:

- **Curated dictionary coverage (~45–60 standard veterinary CBC + Blood Chemistry analytes):**
  - *CBC:* `WBC`, `NEU#`/`NEU%`, `LYM#`/`LYM%`, `MONO#`/`MONO%`, `EOS#`/`EOS%`, `BASO#`/`BASO%`, `RBC`, `HGB`, `HCT`/`PCV`, `MCV`, `MCH`, `MCHC`, `RDW`, `PLT`, `MPV`, `RETIC` → neutral group labels (e.g., *"white blood cell marker"*, *"red blood cell / oxygen-carrying marker"*, *"platelet / clotting marker"*).
  - *Chemistry:* `BUN`, `CREA`, `SDMA`, `PHOS` (*kidney / filtration marker*); `ALT`, `AST`, `ALP`, `GGT`, `TBIL`, `CHOL` (*liver / biliary marker*); `GLU` (*blood sugar marker*); `TP`, `ALB`, `GLOB`, `A/G` (*protein / hydration marker*); `AMY`, `LIPA` (*pancreatic / digestive enzyme marker*); `CA`, `NA`, `K`, `CL`, `NA/K` (*electrolyte / mineral marker*).
  - *Unknown/rare code fallback:* *"Flagged above/below the printout's reference range — vet review."*
- **Summary structure:**
  1. **Panel header:** e.g., `Complete Blood Count (CBC) · 16 parameters extracted`
  2. **Flagged values (High / Low):** Bulleted list with value, unit, printed range, direction, and neutral dictionary label.
  3. **Within printed range:** Compact count + codes.
  4. **Needs manual check / Unclear:** Lists every `needsReview` row (with the specific reason: blurry, flag mismatch, missing reference range) + every `unreadableNotes` entry.
  5. **Non-diagnostic footer:** `AI-extracted readout from uploaded printout — not a diagnosis or treatment recommendation. Vet review required.`
- **Instant offline live-sync:** Editing any row in the draft editor immediately recalculates flags and refreshes the summary in real time (unless staff manually edit the summary text directly, in which case a small `"Refresh summary from rows"` button appears so manual edits are never clobbered).

---

## 4. Transport Architecture: Stateless BYOK Relay (Path A)

Because `api.deepseek.com` typically blocks direct browser CORS requests, a tiny **stateless Cloudflare Worker** (`workers/ai-relay/`) sits between the browser and the upstream AI provider — reusing the proven security pattern from [`workers/assistant-tools/src/index.ts`](../../../workers/assistant-tools/src/index.ts).

```mermaid
sequenceDiagram
    participant Browser as Browser (Clinic Staff)
    participant Relay as Cloudflare Worker (workers/ai-relay)
    participant FS as Firestore REST API
    participant Provider as DeepSeek API (api.deepseek.com)

    Note over Browser: BYOK key stays in localStorage<br/>(entered in Clinic Setup)
    Browser->>Relay: POST /v1/chat<br/>Authorization: Bearer Firebase_ID_Token<br/>X-AI-Provider-Key: sk-...<br/>Body: { clinicId, provider: "deepseek", payload }
    Relay->>Relay: Verify exact Origin + allowlisted provider<br/>Check body <= 2.5 MB
    Relay->>FS: GET clinics/{clinicId}/members/{uid} & clinics/{clinicId}<br/>(using caller's Firebase ID token)
    FS-->>Relay: role valid & aiEnabled == true
    Relay->>Provider: POST /v1/chat/completions<br/>Authorization: Bearer sk-...<br/>(no logging, no key storage, 25s timeout)
    Provider-->>Relay: JSON extraction response
    Relay-->>Browser: 200 JSON (Cache-Control: no-store)
```

### Relay Security & Cost Invariants
- **Zero key custody:** The Worker has **no stored AI API key** and no KV/R2/DB binding. It only forwards `X-AI-Provider-Key` for the duration of the single HTTP request.
- **No SSRF:** Accepts a `provider` enum (`deepseek`, `openai`, `openrouter`, `groq`, `mistral`, `gemini`), mapping server-side to exact hardcoded HTTPS upstream URLs. Custom/arbitrary URLs are rejected (`400`).
- **Firestore rules remain the authority:** Uses the caller's Firebase ID token to verify `clinics/{clinicId}/members/{uid}` and `clinics/{clinicId}.aiEnabled === true` (no Admin SDK credential).
- **Exact CORS & strict caps:** Exact `ALLOWED_ORIGINS` (no `*`), `POST /v1/chat` + `OPTIONS` only, 2.5 MB body cap, 25s timeout, `redirect: 'error'`, `Cache-Control: no-store`, and **zero logging** of auth headers, API keys, images, or clinical outputs.
- **Local Ollama exception:** When Clinic Setup is set to `ollama` (`http://localhost:11434/v1`), requests bypass the cloud relay and talk directly to localhost.
- **Build-time activation gate:** Controlled by `NEXT_PUBLIC_AI_RELAY_URL` (empty = relay disabled; production build keeps AI locked off until explicit owner approval per [`docs/maintenance/production.md`](../../maintenance/production.md#owner-approval-gates)).

> **Shared Clinic PC Caveat (BYOK in Clinic Setup):** Because the DeepSeek key is stored in browser `localStorage` per the BYOK plan, any staff member on that browser can use it while signed in (and technically inspect `localStorage` in DevTools). Set a low monthly spend limit on your DeepSeek account dashboard (e.g., USD 2–5/month) as a hard ceiling, and ensure Clinic Setup's `Clear saved AI settings` / shared-device logout wipe clears `vetcloudpro.ai` when appropriate.

---

## 5. Data Model & Compatibility

Extend `LabResult` in [`types.ts`](../../../types.ts) with **strictly optional, backward-compatible** fields (no migration required for existing records, and compact enough to stay far below `MAX_PATIENT_DOC_BYTES = 900 KB`):

```ts
export type LabResult = {
  id: string;
  date: string;
  testName: string;
  findings?: string;                // Staff/vet findings (or edited summary)
  imageUrl?: string;                // R2 key or legacy data URL
  metrics?: Record<string, string>; // Existing key/value map (e.g. "WBC": "22.4 10^9/L (Ref 6-17) [High]")
  // New optional Phase 1 fields:
  aiSummary?: string;               // Verified readout summary for this specific printout
  aiSource?: 'deepseek' | 'other-byok' | 'demo';
  aiReviewed?: boolean;             // Always true once saved through the review editor
  aiFlaggedCount?: number;          // Quick badge count for DossierLabCard
};
```

- **Why keep `metrics` as `Record<string, string>`?** Existing `DossierLabCard`, `normalizeLabPanels`, and PDF export (`lib/pdf.ts`) already render `lab.metrics` cleanly without breaking legacy patients. Formatted values like `22.4 10^9/L (Ref 6–17) [High]` stay human-readable everywhere immediately.
- **Legacy `PatientRecord.aiLabSummary`:** Keep reading any existing legacy text in Profile Edit mode so nothing is lost, while keeping the new AI readout **strictly on each `LabResult` card** inside **Medical Details**.

---

## 6. Human-in-the-Loop UX Flow (`#medical-records`)

1. **AI Off or No Key Saved:** The editor looks identical to today (manual `+ Add Metric Row` optional, `Findings Summary`, photo upload). Zero clutter or upsell banners.
2. **Photo Uploaded + AI Enabled & Key Saved:**
   - A `Read printout with AI` button appears beside the photo preview (plus optional `Rotate` / `Crop header` controls).
   - Clicking it shows a cancelable progress state (`Reading printout…`) and disables `Save record` while running.
3. **Draft Populated (Unverified State):**
   - Displays a clear banner: **`AI Draft — verify highlighted values against the photo before saving.`**
   - **Panel Name** and **Date** auto-fill *only if blank/default* (never silently overwriting what staff already typed).
   - **AI Summary box** displays the Option B readout (editable textarea, with `"Refresh from rows"` if staff edit rows after manual tweaking).
   - **Analyte Rows section** stays collapsible/optional — uncertain (`⚠ Check photo`) and flagged (`High` / `Low`) rows surface first so staff can verify the important ones in 10 seconds instead of squinting at 20 normal rows. `+ Add Metric Row` remains available.
4. **Explicit Confirmation:**
   - Nothing writes to Firestore until staff click **`Save record`**, which saves via the existing `onUpdatePatient` audited path.
   - `DossierLabCard` displays the saved summary + metric chips cleanly with a subtle *"AI-assisted readout · Staff verified"* note.
5. **Failure Resilience:**
   - Offline → button disabled with `"Reconnect to read printout with AI; manual entry still works."`
   - Rate limit / bad key / unreadable photo → inline alert with actionable message; **never wipes** any existing photo or manual fields.

---

## 7. Phased AI Roadmap (Post-v1 Freeze)

| Phase | Feature | Daily Time Saved | Clinical / Privacy Risk | Dependencies |
| --- | --- | --- | --- | --- |
| **Phase 1 (Ship First)** | **Lab Printout Extraction + Deterministic Summary** (`Medical Details`) + **Stateless BYOK Relay** (`workers/ai-relay`) | **High** (eliminates 3–5 min manual analyte typing per CBC/chem slip) | **Low** (no diagnosis, math-verified, zero owner PII, manual confirmation) | Close v1 freeze; owner approval for new Cloudflare Worker + `aiEnabled` activation |
| **Phase 2** | **Local Multi-Visit Lab Trend Comparison** (pure local TypeScript diff across saved lab records, e.g., `BUN: 42 → 26 mg/dL`) + optional **AI wording pass** for non-CBC slips (urinalysis/external reports) | **Medium–High** (instant recheck clarity for returning pets) | **Very Low** (trend diff is 100% local, zero LLM call) | Phase 1 normalized analyte codes |
| **Phase 3** | **Rough Shorthand → Structured Visit Note Draft** (notes-only inside `Consultation.notes`, no stock/billing) + **Owner Take-Home Care Formatter** (for `DischargeSummaryDialog` / Messenger copy-paste) | **High** (faster day-end encoding & client communication) | **Medium** (requires strict de-identification & no-dosing guardrails) | Separate owner sign-off on sending de-identified clinical text externally |
| **Phase 4** | **Zero-Egress Clinic Query Planner** (promote existing [`lib/workspace-ai.ts`](../../../lib/workspace-ai.ts) beyond localhost/staging) | **Medium** (quick front-desk counts & stock lookups) | **Low** (zero clinic rows leave browser) | Policy & quota review |
| **Explicitly Deferred / Prohibited** | AI diagnosis, differential lists, treatment/dosage recommendations, X-ray/ultrasound interpretation, autonomous stock/billing/payroll writes | — | **Unacceptable** | Forbidden by `AGENTS.md` invariants |

---

## 8. Verification & Accuracy Harness (Before Any Live Rollout)

Before activating Phase 1 on staging or production:
1. **Golden Lab Fixture Suite (15+ synthetic/anonymized mock CBC & blood-chem slips):**
   - Clean thermal CBC, blood chem panel, tilted phone photo, glare/blurred platelet line, missing-decimal trap, `%` vs `#` differential collision, feline vs. canine reference ranges, and a non-lab photo.
   - **Pass criteria:** 100% deterministic math-flag accuracy on extracted numbers, 100% `needsReview` flagging on contradictory/low-confidence rows, 0% diagnostic/treatment language in generated summaries.
2. **Worker Security & Negative Tests (`workers/ai-relay`):**
   - Missing/invalid origin → `403`; missing/invalid Firebase token → `403`; non-member → `403`; `aiEnabled: false` → `403`; arbitrary/non-allowlisted upstream URL → `400`; payload >2.5 MB → `413`; verified zero secret/body logging.
3. **Browser & Offline Demo Checks:**
   - Verify `demo-clinic` triggers **zero** outbound network requests.
   - Verify clicking `Cancel` or closing dossier with an AI draft triggers the existing unsaved-draft guard and writes nothing to Firestore.
   - Verify `Save record` respects `MAX_PATIENT_DOC_BYTES` and renders correctly in `DossierLabCard` and patient PDF export.
4. **Governance:** Follow [`docs/maintenance/production.md`](../../maintenance/production.md#owner-approval-gates) for explicit owner approval before deploying `workers/ai-relay` or changing production build AI flags.
