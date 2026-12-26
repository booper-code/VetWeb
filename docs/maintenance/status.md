# Implementation and release status

**CONDITIONAL GO for development freeze** on re-pinned v1 application candidate
`70ad3b12426577116592d3cd559bf5047bd6e7a7` (re-pinned from the Dec 3 `cdc727a`
baseline with Hybrid Clinic Daybook UI, approved UX Audit Batches A–C, expanded
CI workflow, and end-of-day test alignment). Exact-SHA remote CI
([run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204)),
local Windows checks, and the exact end-to-end Chromium/emulator
delayed-membership-response race check passed within the
[recorded scope](verification-v1.md#re-pinned-v1-candidate-evidence-2026-12-20).
Formal source acceptance and production authorization are **pending**.
Production cutover is **blocked**.
See the [acceptance record](acceptance.md) for the decision and evidence.

Source status reconciled 2026-12-26 (note: v1 acceptance candidate remains
pinned at `70ad3b1`; later commits on `main` are post-pin local/staging work).
Production facts are dated separately in [`production.md`](production.md);
re-verify them before acting.

## How to read this page

| Label | Meaning |
| --- | --- |
| **Verified** | Exercised by the cited automated or recorded live check on the stated environment |
| **Implemented, not verified** | Present in source, but not exercised on the environment that matters, or not deployed |
| **Outstanding gate** | Required before real clinic data or production release |
| **Deferred** | Intentionally not built; requires a new decision |

Local, emulator, isolated-staging, and production evidence are not
interchangeable. A passing local build does not close a live gate.

## Area matrix

| Area | State | Evidence and limits |
| --- | --- | --- |
| Authentication and clinic selection | **Verified** on emulator and hosted synthetic accounts | Sign-in, sign-up, clinic create/select/switch, invitation acceptance, demo bypass. Real verification-email delivery is **not verified** end to end. |
| Invitations and admission | **Verified** for the verified-email rules fix on the then-active ruleset | Live negative and positive checks passed; the fix is deployed in the older ruleset. Current source rules are newer and not live. |
| Roles and ownership | **Implemented, not verified in production**; transitional | Source normalizes to owner/member; legacy editor/viewer map to member. Live rules lag. `viewer` is currently accepted as writable. Role migration and pending invitations are release gates. |
| Patients and dossier | **Verified** on emulator, React, and hosted synthetic checks (v1 baseline); **newer dossier/Phase 2 additions implemented on `main` (post-`70ad3b1`)** | Profiles, owner snapshots, status, notes, photos, dossier, PDF. Post-`70ad3b1` commits (`42e1840`, `16b83e1`, `a911ed3`) added Daybook overview/header declutter, restructured dossier, Rx/statement/discharge PDF exports, personal e-signature & vet credentials (`users/{uid}/profile/account`), patient clinical alerts/DOB fields, household summary, quick-search palette, clinic letterhead/logo, restock export, theme updates, and matching `firestore.rules` updates (not yet run in remote CI or deployed live). No normalized multi-pet owner directory or complete encounter timeline beyond visits/labs. |
| Consultations and treatment visits | **Verified locally; sign-off pending** | Structured visits, bounded stock moves and audit. Emulator rules reject direct catalog-backed creation with the lot flag absent, false and true; trusted lot-mode treatment passed locally. |
| Appointments and follow-ups | **Excluded from production v1 by the clinic owner** | Scheduling remains available in scheduling-enabled builds for staging/QA. The production build disables appointment and follow-up views and reads, including appointment panels in the dossier and end-of-day report. |
| Inventory catalogue | **Verified** on emulator and browser checks | Visit and checkout pickers load the next catalog page without losing selections or drafts; exercised in Chromium with 51 fictional catalog records. Lot and return history remains available. |
| Inventory lots and expiry | **Implemented and isolated-verified; not activated in production** | FEFO, receipts, dispensing, returns, held lots, reconciliation, Manila expiry. Production flag is off; trusted service and rules must be live before activation. |
| Billing and checkout | **Implemented; production receipts disabled** | The end-of-day report surfaces clinic-wide pending visit charges and opens patient Billing directly. Confirmed locally with fictional records. Existing posting, settlement, reversal and recovery boundaries still apply. |
| Payroll | **Implemented; release gates open** | Owners and Members can manage the staff roster. Pay profiles, periods, approvals, payout limits, compensation snapshots, hash-chained ledger, advances, payouts, reversals, and corrections are Owner-only. Payroll review and written accounting-policy approval are pending. |
| Audit | **Implemented metadata protocol; hosted checkpoints deferred** | Owners and Members can read general audit metadata. Immutable head/event records, emulator tests, external Ed25519 checkpoint rehearsal. No clinical-content snapshots. Project admins can bypass rules. |
| Patient images | **Implemented; live Worker lags source** | Private R2, signed URLs, membership checks, upload hardening, deletion disabled. Full-bucket recovery, orphan cleanup, strict quotas, live expiry, and live base64 migration are open. |
| Offline / PWA | **Implemented and locally verified; no write queue** | Public shell, trusted-device read cache, memory-only default, cross-tab clear and server-confirmed connected entry. Offline revocation, marker persistence and SDK cache retention limits remain; see [offline invariants](invariants.md#offline-and-device-behaviour). |
| Backup and export | **Partially verified** | Clinic JSON v2, referenced-image tools, full-bucket R2 tool and offline verifier, hosted fictional restore. No in-app restore. Production recovery sign-off is open. |
| AI and assistant | **Verified locally and on isolated staging (Gemini); live clinical AI deferred in production** | Provider-agnostic settings (Gemini default `gemini-2.5-flash`), model discovery, deterministic assistant/briefing, and the human-reviewed non-diagnostic Lab Printout AI Harness (analyte grid removed; narrative + flagged-bullet summary; live rotate/crop preview; undefined `attendingVetId`/`attendingVetName` Firestore save bug fixed). Verified locally (unit/golden/UI/browser demo QA with zero network calls) and on isolated staging (`vetcloudpro-staging-6f819b`, 2026-12-26 on `d45730c` with synthetic canine CBC and unassigned attending vet: 10% header crop, live `gemini-3.5-flash-lite` HTTP 200 extraction matching the approved 20-analyte layout, Firestore commit HTTP 200 without `attendingVetId` error, and post-reload persistence showing `AI-assisted readout · Staff verified · 5 flagged` with no metrics grid; `gemini-3.8-flash` returned HTTP 503). Live DeepSeek and live `workers/ai-relay` remain unverified. Production build locks AI off. |
| Reports | **Partial** | Saved clinical visits are reported by actual Manila visit day, including walk-ins. Drafts and legacy records without an actual visit timestamp are excluded. The new composite index requires production `READY` evidence. |
| CI | **Passed for pinned v1 candidate SHA (`70ad3b1`); remote run pending on expanded `verify.yml`** | [Verify application run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204) passed in 7m13s on `ubuntu-latest` (Node 24.22.2, Java 21) for `70ad3b12426577116592d3cd559bf5047bd6e7a7` (2026-12-20). `.github/workflows/verify.yml` now also covers `test:lab-ai`, `ai-model-discovery`, `signature`, `phase2-helpers`, `patient-dossier.browser`, and `patient-admission.browser`; remote CI run on post-`70ad3b1` `main` is pending. |
| Final v1 source acceptance | **Pending** | The [acceptance record](acceptance.md) contains local verification, exact-SHA remote CI, and the passed Chromium/emulator delayed-membership-response race check. Treatment and payroll sign-offs and written clinic accounting-policy approval remain open. |
| Production deployment | **Not production-ready** | Pilot hostname not serving; Cloud Run origin placeholder; rules/Worker behind source; legacy staging shares the production backend; recovery sign-off open. |

## Verified implementation highlights

These are safe to describe as working in the stated environment, with the limits
above:

- Multi-clinic email/password authentication, clinic creation, invitations, and
  atomic membership/index writes.
- The verified-email invitation admission fix on the deployed older ruleset.
- Patient records, dossiers, PDFs, and owner JSON export.
- Structured treatment visits with occurred time, actor, bounded stock moves, and
  audit, verified locally and in emulator tests.
- Closing the dossier by Escape or its close button confirms discarding a changed
  visit draft; verified in Chromium at phone and desktop widths.
- Appointments, follow-up queue, manual reminders, and calendar export, verified
  locally (not deployed).
- Inventory catalogue, CSV import idempotency, expiry notices, and audit.
- Billing charges/payments/settlements/reversals, recovery markers, ledger check,
  and end-of-day close, verified locally and in synthetic hosted checks.
- Owner-only payroll periods, approvals, advances, payouts, reversal, corrections,
  and hash-chain verification, verified locally/emulator; members retain roster
  access. Production accounting-policy approval is open.
- Private image upload/read/signed URL path, with the recorded live caveats.
- Offline read-only shell and trusted-device behaviour, verified locally.
- Hybrid Clinic Daybook UI and approved UX Audit Batches A–C (mobile 44px touch
  targets, contrast fixes, and Daybook browser checks), verified locally in
  Chromium.
- Fictional local and hosted restore drill, including cross-project Firestore,
  synthetic Auth password import, private R2 delivery, and fixture ledger
  reconciliation.

## Outstanding production gates

Blocking until closed and signed off. See
[`production.md`](production.md#release-gates) for the full list and owners.

1. Formal source acceptance for the pinned SHA, with green remote CI, treatment
   and payroll sign-offs, and written clinic accounting-policy approval.
2. Cloud Run connectivity exception (Option C) and a service rebuilt from the
   accepted commit.
3. Pilot frontend deployment; Cloud Run origin no longer a placeholder.
4. Rules, indexes, Worker, service, and frontend from the same commit; role
   migration and invitation reissue. The new `consultations(status ASC,
   occurredAt ASC)` composite index must be `READY` before frontend cutover.
5. Legacy shared staging isolated or retired; pilot origin in Auth and image
   allowlists; no wildcard CORS.
6. Recovery sign-off: first `READY` native backup, independent encrypted copy,
   Auth recovery, full-bucket R2 copy, restore drill, measured RTO/RPO.
7. Real verification-email delivery and reset flow.
8. Historical provider-key revocation confirmed.
9. Strict quotas or accepted risk; orphan retention/cleanup; external image-host
   policy.
10. Live signed-URL expiry, live base64 migration, and any required physically
    separate device check.
11. Privacy/security/operational review appropriate to real clinic data,
    including documented disposition of trusted-device revocation/cache limits.
12. Written authorization for live changes, fictional pilot activation and smoke
    checks, monitoring/rollback, and separate sign-off before real clinic data.

## Continuation plan

1. **Formal source acceptance.** Exact-SHA remote CI (`Verify application`
   [run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204))
   and the exact end-to-end Chromium/emulator delayed-membership-response race
   check passed for `70ad3b12426577116592d3cd559bf5047bd6e7a7`. Collect
   treatment and payroll sign-offs and the separate written clinic
   accounting-policy approval, then record the release owner's decision when
   those conditions are met.
2. **Production preparation.** Review the [release gates](production.md#release-gates),
   obtain the recovery owner's independently recorded sign-off, prepare matching
   artifacts and an isolated fictional rehearsal, and record the security,
   offline/cache, image, cost and rollback decisions still needed for cutover.
3. **Production authorization.** Obtain the written Option C exception and
   approvals for each live change. Follow the
   [ordered cutover](../PRODUCTION-CUTOVER.md), verify the disposable pilot and
   obtain separate approval before admitting any real clinic records.
4. **Future maintenance.** Use the [development guide](development.md) for scoped
   change branches and update evidence with each change. Keep optional features
   deferred; if the v1 application candidate changes, re-pin and verify its SHA.

## Deferred functionality

Do not start these without a new product and safety decision:

- Clinical AI analysis, diagnosis, treatment recommendation, or autonomous
  execution.
- A live hosted assistant model or unrestricted database access.
- Appointment and follow-up scheduling in production v1.
- Offline clinical write queue or draft synchronization.
- In-app clinic restore or account deletion.
- Receipt history and receipt-based reporting in the production pilot.
- Clinic-configurable timezone. The clinic business day and end-of-day reporting use Asia/Manila.
- Supplier/purchase-order, multi-location, or advanced lot planning.
- Tax, accounting, payroll-compliance, SMS/email reminders, attendance, and HR.
- MFA enrollment for the application.
- Full financial reporting suite or guarantee of whole-clinic totals.
- Reference-aware R2 deletion and orphan cleanup.

## Claims to avoid

Do not say, without new evidence:

- "production ready", "fully secure", "compliant", or "audited";
- "backed up" because a JSON file was exported;
- "verified on mobile" because a 390 px viewport passed;
- "verified live" because an emulator or local build passed;
- "AI-powered diagnosis" or "AI recorded the visit";
- "viewer is read-only" under the current rules;
- "recovery is complete" before the production sign-off;
- "deployed" because a commit was pushed.

## What to update

When a gate closes, record the date, environment, exact artifact/version, and
evidence in the owning runbook, then update this page. When new work is deferred,
add it here and in [`decisions.md`](decisions.md) if it changes a settled choice.
