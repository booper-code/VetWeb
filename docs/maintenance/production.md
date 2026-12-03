# Production deployment, recovery, and approvals

**Release status is provisional.** The application is a pilot candidate, not a
production-ready clinic system. It must not hold real clinic records until every
gate in this document is closed and signed off. Nothing here authorizes a
deployment.

The exact, ordered release procedure is
[`../PRODUCTION-CUTOVER.md`](../PRODUCTION-CUTOVER.md). This page explains the
requirements, the current verified state, and who must approve what.

The [v1 acceptance record](acceptance.md) pins the locally verified application
candidate and its conditional development freeze. Formal source acceptance is
pending; production cutover has separate gates and written approvals below.

## Current verified state

Point-in-time evidence recorded **2026-12-02**. Re-verify before acting; live
state changes without the repository changing.

| Item | Recorded state |
| --- | --- |
| Production Firebase project | `vetcloudpro` |
| Isolated staging project | `vetcloudpro-staging-6f819b`; preview returns HTTP 200 and shows **Isolated Firebase project** |
| Legacy shared staging | `https://vetcloudpro-staging.jmferrari16.workers.dev` still serves an older export against `vetcloudpro`; retire or isolate before real data |
| Cloud Run service | `vetcloudpro-inventory` in `vetcloudpro` / `asia-southeast1`, revision `00001-khl` |
| Cloud Run access | IAM requires authentication; unauthenticated requests returned 403 |
| Cloud Run origin | `INVENTORY_LOT_APP_ORIGIN=https://app.example.invalid` — placeholder, not the pilot origin |
| Approved pilot hostname | `https://vetcloudpro-pilot.jmferrari16.workers.dev` — not serving (HTTP 404, no Worker) |
| Image Worker | `https://vetcloudpro-images.jmferrari16.workers.dev`, deployed version `7493f7ae…`; allowlist does not include the pilot origin |
| Firebase Auth domains | Production and legacy staging domains; pilot origin absent |
| Firestore protection | Deletion protection and PITR enabled; daily 14-day and weekly 56-day schedules created; no native backup listed at the check |
| Firestore indexes | Prior evidence recorded the consultation history index as `READY`. The new report index `consultations(status ASC, occurredAt ASC)` is declared in source; live readiness is unverified. |
| Firestore rules | Live rules are older than current source; role predicates differ |
| Production build | `build:production` forces receipt history and AI off and excludes appointments and follow-ups per the clinic owner's v1 decision. |
| Recovery rehearsal | Local and hosted fictional restores passed; production recovery sign-off is open |
| CI | Workflow exists with pinned action SHAs; an earlier staging candidate passed, but green CI for the final integrated SHA is not recorded here |

## Release gates

Gates are blocking until their required evidence and approvals are recorded.
Where a gate allows an exception or risk disposition, record it in writing.

### 1. Release acceptance

- Obtain treatment sign-off. Local emulators verified direct client rejection
  with the lot flag absent, false, and true and the trusted treatment path in
  lot mode. Attach exact-candidate hosted rehearsal evidence before cutover.
- Payroll owner review and written clinic accounting-policy approval for
  closed-period corrections are separate, pending gates.
- Full integrated application SHA is recorded; green remote CI on that exact SHA
  is pending.
- Attach the sign-offs, accounting-policy approval, and completed
  [source-acceptance record](acceptance.md) to the release evidence.
  Production deployment still requires the remaining gates and approvals.

### 2. Cloud Run connectivity

- The 2026-12-02 decision recommends **Option C**: service-scoped public
  invocation with application-level Firebase authentication and clinic
  authorization. It is a recommendation, not an approval.
- Keep Cloud Run IAM authentication required until the written guardrail
  exception is recorded.
- Do not add `allUsers` at project level or
  `run.googleapis.com/invoker-iam-disabled`.
- If organization policy rejects the exception, stop; do not work around it.
- The existing `00001-khl` image predates the treatment and payroll fixes. Rebuild
  from the accepted commit, record the full digest, and do not use the old
  revision as a rollback source.

### 3. Hosting and allowlists

- Build and publish the pilot frontend from the verified `out-production`
  artifact with `wrangler.production.jsonc`.
- Add the exact pilot origin to Firebase Auth authorized domains and the image
  Worker `ALLOWED_ORIGINS` in the same coordinated window. Preserve existing
  entries; remove legacy origins as approved.
- Verify exact-origin CORS preflight, no wildcard, and no allow-origin header for
  unapproved origins.
- Verify the pilot serves no TEST STAGING banner and sends the required headers.
- Verify the pilot excludes scheduling and AI while retaining saved clinical
  visits and pending charge review in the end-of-day report.

### 4. Rules, roles, and data contract

- Publish rules, indexes, Worker, service, and frontend from the **same** final
  commit. Do not mix candidates.
- Revoke or supersede pending Viewer invitations and reissue them as Member
  invitations. Existing Viewers become writable Members under the new model;
  document that rather than implying read-only access.
- Confirm the required indexes are `READY` before frontend cutover, including
  the collection-scope `consultations(status ASC, occurredAt ASC)` composite
  index used by the saved clinical visit report.
- Confirm direct client creation of catalog-backed visits is rejected regardless
  of `inventoryLotsEnabled`.

### 5. Recovery

- Obtain written sign-off from the recovery owner (the workstream historically
  called **Session 2**); do not duplicate exports, copies, Auth recovery or
  restore drills. See the [recovery runbook](../RECOVERY-REHEARSAL.md).
- Required evidence: first native backup `READY`, independent encrypted copy,
  Auth recovery material (UID map and password-hash coverage or an approved reset
  plan), full-bucket R2 copy with verification, successful restore drill, and a
  measured RTO/RPO.
- If any recovery item is unresolved, stop the cutover.
- Deployment rollback does not revert clinic data.

### 6. Security and operations

- Real verification-email delivery and reset flow tested end to end from the
  pilot origin, including invitation continuation.
- Historical AI-provider credentials confirmed revoked/rotated; never reproduce
  them.
- Strict storage quotas and global usage protection, or an explicit accepted
  risk. Worker rate limits are approximate and per-location, not hard quotas.
- Reference-aware orphan retention and cleanup design; keep R2 deletion disabled
  until it is reviewed and rehearsed.
- Approved external image-host/privacy policy.
- Live signed-URL expiry, live base64 migration, and a physically separate
  browser/device check where the release requires them.
- Privacy/security/operational review appropriate to real clinic data.
- Record the release owner's disposition of the trusted-device limits during
  that review. Offline devices cannot learn new membership revocations. The
  Firestore SDK manages IndexedDB cache retention; confirmed revocation clears
  scoped app state and in-memory recovery, without guaranteeing erasure of
  cached records or persisted recovery data. Unavailable marker storage can
  lose revocation state on reload or leave stale markers. Connected workspace
  entry must confirm canonical membership and role with the server even when
  marker storage fails. Keep memory-only as the default, trusted cache
  read-only, and verify these behaviors with fictional accounts during isolated
  rehearsal. See [offline invariants](invariants.md#offline-and-device-behaviour).

### 7. Pilot activation

- Enable `inventoryLotsEnabled: true` only on the disposable pilot clinic, using
  trusted administrative access, after service, rules, Worker, frontend, and
  allowlists are live.
- Keep the flag unchanged for every other clinic.
- Verify one trusted treatment, one lot receipt/dispense/return, one billing
  reconciliation, and one payroll payout/ledger entry.
- Verify revoked/disabled tokens return 401 and cross-clinic/non-member calls are
  denied with no partial writes.

## Cutover sequence (summary)

The authoritative checklist is
[`../PRODUCTION-CUTOVER.md`](../PRODUCTION-CUTOVER.md). In order:

1. Freeze and record the accepted SHA, CI run, sign-offs, live baseline, and
   rollback target.
2. Attach the recovery sign-off and rehearse the accepted artifact on the
   isolated project.
3. Isolate or retire the legacy shared staging site.
4. Publish rules and indexes with approval; verify index readiness, migrate
   roles/invitations, and update Auth domains and the image Worker allowlist.
5. Deploy the rebuilt trusted service while it is still private.
6. Apply the approved Cloud Run connectivity decision and run the connectivity
   probes.
7. Publish the verified pilot frontend.
8. Enable mandatory inventory-lot mode on the pilot clinic.
9. Verify trusted treatment, lots, billing, and payroll.
10. Verify the pilot end to end with fictional accounts and records.
11. Record deployment IDs, hashes, versions, sign-offs, and monitoring.

Stop on any failed check; do not continue to the next step.

## Rollback and stop conditions

- On regression, halt rollout and pause trusted treatment, inventory, and payroll
  writes.
- If public access must be shut off, remove the service-scoped `allUsers` binding
  and verify unauthenticated requests return 403.
- Roll back only to a revision, Worker, and frontend built from an integrated
  release that contains both accepted fixes.
- Never restore `00001-khl`, the placeholder origin, wildcard CORS, disabled
  email verification, or older/permissive rules to make an older UI work.
- If no compatible integrated revision exists, fix forward. Do not roll back the
  security fix or the role model.
- Rollback does not revert clinic data. Reconcile uncertain operations by their
  original operation IDs.

## Recovery requirements

There is no in-app clinic restore. Recovery uses provider-level artifacts plus
the repository tools.

| Artifact | Covers | Does not cover |
| --- | --- | --- |
| Clinic JSON export (v2) | Clinic, members, invitations, patients, inventory and lots, consultations, appointments, billing, staff, audit, corrections, stock returns; pay profiles and payroll only in an Owner export | Member exports omit owner-only payroll collections. No user-side membership index, import receipts, Auth users, image bytes, rules, indexes; paged, not point-in-time |
| Referenced-image tools | Images named by a clinic JSON export, with hashes | Unreferenced/orphan objects; does not rewrite references |
| Full-bucket R2 tool | Every object, original keys, sizes, content types, SHA-256 | Firestore/Auth; encryption/custody are separate |
| Full recovery set | Typed Firestore export/backup, Auth recovery plan, R2 bytes, matching app/rules/indexes/Worker config | Must be verified; coverage gaps must be explicit |

For a real incident: pause writes, choose a common cutoff, preserve pending
operation IDs, restore into an empty isolated destination, verify counts/types/
links/hashes, restore identity and images, reconcile financial and stock
ledgers, and keep writes paused until the incident lead approves cutover. See
[`../RECOVERY-REHEARSAL.md`](../RECOVERY-REHEARSAL.md),
[`../CLINIC-RECOVERY.md`](../CLINIC-RECOVERY.md), and
[`../R2-BUCKET-BACKUP.md`](../R2-BUCKET-BACKUP.md).

Do not assign a production RTO/RPO from the fictional drill. Measure the full
workflow at representative volume first.

## Owner approval gates

The **owner** is the clinic/release owner, not an AI agent, editor role, or
Firebase administrator login. Record approval in writing (issue, change record,
or signed checklist) before the operation. When in doubt, stop and ask.

| Operation | Approval required |
| --- | --- |
| Deploying the frontend, service, Worker, or rules | Release owner, after the gates above |
| Publishing Firestore rules or indexes | Data/backend owner, coordinated with app and Worker |
| Role migration, invitation reissue, membership changes | Clinic owner + data owner |
| IAM change, `allUsers` invoker, connectivity exception | Cloud/backend owner + release owner |
| Auth authorized domains, image CORS allowlist | Security/backend owner |
| Enabling inventory-lot mode on a clinic | Clinic/data owner |
| First real clinic record, seeding, import, or migration | Clinic owner, after privacy/security review |
| Payroll closed-period policy or accounting treatment | Clinic owner + payroll reviewer |
| Backup retention, independent copy, restore, or deletion | Recovery owner (Session 2) + clinic owner |
| Rotating/revoking secrets or provider keys | Security owner |
| Ownership transfer or account deletion | Clinic owner, explicit and separate |
| Paid service, plan upgrade, or spend increase | Owner with current pricing/usage review |
| Publishing assistant tools or enabling clinical AI | Owner + privacy/clinical review |
| Deleting R2 objects or purging orphans | Owner + reviewed cleanup plan |
| Rewriting shared Git history or force-pushing | Repository owner |

No agent may treat a prior approval as standing consent for a different
environment, clinic, or release.

## Cost and quota guardrails

The 2026-12-01 baseline was about **1.24 MiB** of Firestore data. Native
protection is projected at roughly **$0.0012/month** at that size or about
**$1/month at 1 GiB** with the same retention. The low-traffic baseline is
approximately **$0–$5/month plus backup/export charges**, assuming free-tier
headroom. This excludes domains, taxes, storage media, and operator time.

- Use budget alerts and review billed usage. Alerts and a one-instance cap do not
  cap spend.
- Keep Cloud Run `minScale: 0`, `maxScale: 1` for the pilot unless a new decision
  changes it.
- Worker rate limits are approximate and per-location; they are not a hard quota.
- Reprice from measured Firestore reads, image volume, and Cloud Run latency
  before approving a larger rollout.

## Monitoring after activation

- Watch 401/5xx rates, latency, instance count, and cost.
- Review after 30 days or the first 100 pilot inventory/payroll operations,
  whichever comes first.
- Keep a clinic closed to treatment if activation or verification fails.
- Preserve operation IDs and evidence for any unresolved write.
