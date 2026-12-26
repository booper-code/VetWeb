# Architecture and infrastructure

The [acceptance record](acceptance.md) identifies the locally verified v1
candidate. Live deployment state is recorded separately in
[`production.md`](production.md); re-verify it before acting.

## What the system is

VetCloudPro is a multi-clinic veterinary practice-management web application. It
covers patient records and dossiers, consultations and treatment visits,
appointments and follow-ups, inventory and lot-tracked stock, billing and
payments, end-of-day close, staff and payroll, audit, patient images, PDF/JSON
exports, and an offline demo with session-only edits.

The product is an operational pilot candidate. It is **not** a certified medical
record, accounting, tax, or payroll-compliance system. See
[`status.md`](status.md).

## Runtime topology

```text
Browser
  Next.js App Router client (React 19, TypeScript, Tailwind)
  |
  |-- Firebase Web SDK (lazy-loaded)
  |     Auth: email/password + verification
  |     Firestore: tenancy, clinical, inventory, billing, payroll, audit
  |
  |-- Cloudflare Worker: patient images ---- private R2 bucket
  |     signed URLs, membership checks, deletion disabled
  |
  |-- Cloud Run Node service (trusted writes)
  |     POST /inventory-lots
  |     POST /payroll
  |     Firebase Admin SDK, Firebase ID-token verification,
  |     clinic membership check, idempotent operation IDs
  |
  |-- Cloudflare Worker: assistant-tools (read-only, activation-gated)
  |     no model key, no admin credential, no billing route
  |
  |-- Cloudflare Worker: ai-relay (stateless BYOK proxy, activation-gated)
        zero key custody, membership + aiEnabled check via caller token,
        allowlisted provider origins only, disabled in production builds
```

Frontend hosting is a **static export** served by Cloudflare Workers Static
Assets (legacy staging) or Firebase Hosting (isolated staging preview). There is
no Next.js server runtime in the deployed app, no Next API route, and no Cloud
Functions. Firestore rules authorize browser data access; the trusted Node
service enforces authorization for Admin SDK writes, and the image Worker
checks membership before issuing signed URLs. UI visibility is not authorization.

The ordinary `npm run build` still produces a normal Next.js build for local
development. The staging and production profiles set `output: 'export'`.

## Technology

| Layer | Technology |
| --- | --- |
| UI | Next.js 16.4.6 App Router, React 19.2.4, TypeScript 5.x, Tailwind CSS v4, lucide-react |
| Client data | Firebase Web SDK 12.19.0 (Auth + Firestore), lazy imports |
| PDF | `jspdf` + `jspdf-autotable`, generated client-side |
| Trusted service | Node 24.22.2, `firebase-admin` 14.x, bundled with esbuild, Linux container on Cloud Run |
| Images | Cloudflare Worker + private R2 (`vetcloudpro-images`) with short-lived HMAC-signed URLs |
| Frontend hosting | Cloudflare Workers Static Assets; Firebase Hosting for the isolated preview |
| Tests | Node test runner, jsdom/React, Firebase emulators, Playwright Chromium |
| CI | GitHub Actions `.github/workflows/verify.yml` |
| Toolchain pin | Node `24.22.2` (`.node-version`), Java 21 for emulators |

## Code map

| Path | Responsibility |
| --- | --- |
| `app/page.tsx` | Top-level `App`: workspace state, clinic selection, tab routing, CRUD orchestration |
| `app/layout.tsx`, `app/globals.css`, `app/theme.css` | Shell, theme tokens, fonts |
| `components/` | Screens and feature UI; keep business validation out of presentation where a domain module exists |
| `lib/` | Domain logic: Firebase handles, clinics, patients, consultations, appointments, billing, payroll, inventory lots, AI, images, offline, exports |
| `types.ts` | Shared TypeScript types for documents, drafts, and commands |
| `constants.ts` | Legacy Biñan workspace identifiers kept for migration reference |
| `server/` | Trusted Node service: inventory-lot, treatment, billing, and payroll transactions |
| `workers/image-service/` | Patient image Worker, R2 binding, signing, authorization |
| `workers/assistant-tools/` | Read-only assistant lookup Worker; not activated in production |
| `workers/ai-relay/` | Stateless BYOK AI proxy Worker for browser CORS-blocked providers (e.g. DeepSeek); activation-gated and forced off in production builds |
| `deploy/` | Cloud Run manifest and container definition |
| `scripts/` | Static build, backups/restores, migration, audit checkpoints, assistant evaluation |
| `tests/` | Unit, React, emulator, and browser suites |
| `firestore.rules` | Authorization and write invariants; the access-control boundary |
| `firestore.indexes.json` | Required composite indexes |
| `firebase.json`, `firebase.staging.json` | Emulator and hosting configuration |
| `wrangler.staging.jsonc`, `wrangler.production.jsonc` | Static-asset Worker targets |
| `docs/maintenance/` | This handbook |

## Tenancy and authentication

Canonical membership is `clinics/{clinicId}/members/{uid}`. The user-side clinic
picker index is `users/{uid}/clinics/{clinicId}`. Clinic creation and invitation
acceptance must write both sides atomically; rules verify the pairing.
Connected workspace entry confirms canonical membership and role with the
server before opening, including after reload or reinvitation. See the
[offline invariants](invariants.md#offline-and-device-behaviour) for cache limits.

Authentication is Firebase email/password. Invitations are addressed to an exact
email and require `email_verified == true`; an invitee can read, claim, and
accept only the matching invitation. Invitations expire after seven days. There
is one owner per clinic; ownership transfer is an explicit atomic protocol.

The built-in demo workspace uses the synthetic clinic id `demo-clinic` and never
touches Firebase or R2. It exists for offline demonstrations and tests. Real
sign-in never reuses demo data.

## Roles

Current source normalizes roles to **`owner`** and **`member`**. Legacy stored
values `editor` and `viewer` are accepted and normalized to `member`.

The current rules helper also accepts `owner`, `member`, `editor`, and `viewer`
as writable. This is a deliberate migration state, not proof that `viewer` is
read-only. The live rules and the pending invitation population are older than
this source. Treat role semantics as a coordinated migration, not a UI-only
change. See [`invariants.md`](invariants.md#authorization-and-roles) and
[`production.md`](production.md).

Owner-only capabilities include team and invitation management, pay profiles,
frozen compensation snapshots, payroll periods, approvals and previews, advances,
payouts, reversals, corrections, the clinic-wide AI switch, image upload pause,
and ownership transfer. Payroll administration is owner-only
in the app, Firestore rules, and the trusted `/payroll` service. Members retain
ordinary clinical, inventory, and billing operations, staff roster management,
and read access to general audit metadata. Scheduling writes are supported
outside the v1 production build. A member may be an editor (or legacy viewer)
by another name; there is no separate receptionist, veterinarian, or cashier role.

## Firestore data model

All clinic data is under `clinics/{clinicId}`. The main collections are:

| Area | Collections / paths |
| --- | --- |
| Tenancy | `clinics/{clinicId}`, `members/{uid}`, `invitations/{inviteId}`, `users/{uid}/clinics/{clinicId}`, `users/{uid}/profile/account` (private per-user e-signature and vet license metadata) |
| Patients | `patients/{patientId}` (owner contact snapshots, optional `birthDate`/`birthDateEstimated` and `clinicalAlerts`) |
| Clinical | `consultations/{consultationId}`, `consultationCorrections/{correctionId}` |
| Scheduling | `appointments/{appointmentId}` |
| Inventory | `inventory/{itemId}`, `inventory/{itemId}/lots/{lotId}`, `inventoryLotOperations/{operationId}`, `inventoryImportReceipts/{itemId}` |
| Billing | `billingEntries/{entryId}`, `billingStockReturns/{entryId}`, `patientVisitBilling/{patientId}`, `billingPaymentRecovery/{uid}/patients/{patientId}` |
| Payroll | Member-readable roster `staff/{staffId}`; owner-only `payProfiles/{staffId}`, `payrollPeriods/{periodId}` (with `payoutLimits/{staffId}`, `payoutState/{summaryId}`, and `compensations/{staffId}`), `payrollLedger/{entryId}`, `payrollMeta/ledger`, and `payrollReconciliations/{staffId}` |
| Audit | `auditHeads/{headId}`, `auditEvents/{eventId}` |
| Workspace config | `workspaceConfig/consultationHistory` |

Clinic-level flags include `inventoryLotsEnabled`, AI enable/disable, and image
upload pause, plus owner-editable letterhead/contact fields (`address`, `phone`,
`email`, `logoDataUrl`). Staff roster records also support optional license
fields (`prcLicense`, `ptrNumber`, `tinNumber`, `s2Number`). Exact field names
live in `types.ts` and the rules.

`firestore.indexes.json` defines indexes for consultation history, completed
clinical visits by status and actual visit time (`occurredAt`), billing by
patient/sequence and business day, and appointments by status / occurrence /
type / due time. The end-of-day report queries completed clinical visits in the
selected Manila day and pending visit charges across days. The production build
excludes scheduling, including the separate completed-appointments query.

## Trusted write service

The Cloud Run service exists because Firestore rules cannot safely perform
arbitrary multi-document reads, list iteration, or cross-document transactions
for lot allocation and payroll. The service:

- runs with its own service account and the Firebase Admin SDK;
- verifies the caller's Firebase ID token and clinic membership;
- accepts only `POST /inventory-lots` and `POST /payroll` plus preflight;
- restricts CORS to one exact configured origin, with `Vary: Origin`;
- caps request bodies at 64 KiB;
- uses validated, idempotent operation IDs so a retry cannot double-post stock,
  billing, or payroll;
- constructs the immutable lists that rules cannot iterate over.

Admin SDK access bypasses Firestore rules, so the service — not IAM alone — must
enforce clinic scope and role. Never expose an Admin credential to the browser,
and never let a client write the audited collections directly.

The service is optional for notes-only clinical work and non-lot catalogues. It
becomes mandatory for lot-tracked stock, catalog-backed treatment visits, and
payroll. The production build points `NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT` and
`NEXT_PUBLIC_PAYROLL_ENDPOINT` at the approved Cloud Run origin.

## Patient images

`workers/image-service` verifies the Firebase token against Google JWKS, then
checks membership by reading `clinics/{clinicId}/members/{uid}` with the caller's
own token, so Firestore rules remain authoritative.

- `POST /upload` — owner/member/editor upload; magic-byte sniff, 5 MB cap.
- `POST /file-urls` — any member; up to 100 keys; 64 KiB body cap.
- `GET /file` — serves an R2 object only with a valid HMAC signature.
- `DELETE /file` — returns 405; deletion is intentionally disabled.
- Signed URLs expire after 15 minutes; revoking membership does not revoke an
  already-issued URL.
- Rate limits are approximate per-location limits, not a global quota.

Legacy patients may still contain base64 image data URLs. `lib/images.ts`
compresses images before write and enforces `MAX_PATIENT_DOC_BYTES` (900 KB)
because Firestore caps a document at 1 MiB. The app renders both legacy base64
and R2-backed images.

## Offline and PWA behaviour

The deployed app is a static export with a service worker and an explicit
offline shell. By default, sessions stay in memory. A user may mark a device as
trusted, which enables read-only cached records and an offline banner. There is
**no offline clinical write queue**. Signing out or clearing device data must
clear cached state; a blocked IndexedDB deletion must report failure rather than
claim success.

The demo workspace is always session-only and makes no Firebase or R2 requests.

## Build artifacts and environments

| Command | Artifact | Use |
| --- | --- | --- |
| `npm run dev` | local dev server | ordinary development |
| `npm run build` | `.next/` | normal Next build, type-check included |
| `npm run build:staging` | `out/` | static export for staging / isolated preview |
| `npm run build:production` | `out-production/` | locked production pilot artifact |
| `npm run build:inventory-lots` | `.next/inventory-lot-service.cjs` | trusted Node service bundle |
| `docker build -f deploy/inventory.Dockerfile` | Linux/amd64 image | Cloud Run service |

`build:production` requires `VETCLOUD_PRODUCTION_NODE_ORIGIN` and
`VETCLOUD_PRODUCTION_IMAGE_ORIGIN` as bare HTTPS origins. It derives the two
service endpoints, locks the image Worker URL, disables AI and scheduling,
clears `NEXT_PUBLIC_ASSISTANT_TOOLS_URL` and `NEXT_PUBLIC_AI_RELAY_URL`, and
forces `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`. Do not publish the assistant-tools
or ai-relay Workers or provision provider keys for the pilot.

Both static profiles write `_headers` with `noindex`, `nosniff`, frame denial,
referrer policy, permissions policy, and no-cache rules for the shell and service
worker.

## Environment variables

| Variable | Purpose | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_IMAGE_WORKER_URL` | Patient image Worker origin | Public, inlined at build; empty keeps legacy base64 |
| `NEXT_PUBLIC_ASSISTANT_TOOLS_URL` | Read-only assistant lookup Worker origin | Leave empty unless separately approved; production forces empty |
| `NEXT_PUBLIC_AI_RELAY_URL` | Stateless BYOK AI relay Worker origin (`workers/ai-relay`) | Leave empty unless separately approved; production forces empty |
| `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS` | Optional import-receipt collection | Must match deployed rules; production forces `0` |
| `NEXT_PUBLIC_PAYROLL_ENDPOINT` | Trusted `/payroll` URL | Production derived by `build:production` |
| `NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT` | Trusted `/inventory-lots` URL | Production derived by `build:production` |
| `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` | Isolated staging web SDK JSON | Rejected by production builds |
| `VETCLOUD_PRODUCTION_NODE_ORIGIN` | Approved Cloud Run origin | Build-time only |
| `VETCLOUD_PRODUCTION_IMAGE_ORIGIN` | Approved image Worker origin | Build-time only |
| `GOOGLE_CLOUD_PROJECT` | Cloud Run project | Service runtime |
| `INVENTORY_LOT_APP_ORIGIN` | Exact allowed frontend origin | Service runtime; no wildcard |
| `IMAGE_TOKEN_SECRET` | Worker signing secret | Worker secret; never commit |
| `RESTORE_CLINIC_ID` | Restore-test scope | Required by the referenced-image restore tool |

Never commit `.env*` (except `.env.example`), service-account keys, provider API
keys, tokens, signing secrets, patient records, or backup manifests.

## Infrastructure inventory

| Resource | Identifier |
| --- | --- |
| Production Firebase project | `vetcloudpro` |
| Isolated staging Firebase project | `vetcloudpro-staging-6f819b` |
| Cloud Run service | `vetcloudpro-inventory` in `vetcloudpro` / `asia-southeast1` |
| Cloud Run service account | `vetcloudpro-inventory@vetcloudpro.iam.gserviceaccount.com` |
| Image R2 bucket | `vetcloudpro-images` (private) |
| Image Worker | `https://vetcloudpro-images.jmferrari16.workers.dev` |
| Legacy shared staging | `https://vetcloudpro-staging.jmferrari16.workers.dev` |
| Isolated staging preview | `https://vetcloudpro-staging-6f819b--phase3-rehearsal-nt9wadp2.web.app` |
| Approved pilot hostname (not serving) | `https://vetcloudpro-pilot.jmferrari16.workers.dev` |

Identifiers are configuration, not proof of current deployment. Verify versions,
revisions, rulesets, and allowlists before relying on them.

## Deliberate constraints

- Stay within Firebase Spark, Cloudflare free/paid-as-approved, and Cloud Run
  light-usage budgets unless a separate spending approval exists.
- No paid backend, Cloud Functions, Blaze upgrade, or messaging subscription by
  default.
- No server-side rendering in the deployed app; new features that need a server
  runtime require a new hosting decision.
- No autonomous clinical AI, no unrestricted database access for the assistant,
  and no AI-generated diagnosis or treatment recommendation.
- No offline write queue, no silent history rewrite, and no hard delete of
  clinical or financial records.
- No wildcard CORS, no public R2 bucket, and no broad IAM invoker binding.
