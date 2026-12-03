# Architectural decisions and rationale

These are the settled decisions a maintainer should understand before changing
the system. They are recorded as lightweight ADRs: decision, reason,
consequence, and status. A decision marked **provisional** may change only with
the owner approval described in [`production.md`](production.md).

## ADR-01 — Static frontend plus Firebase, no application server by default

**Decision:** Deploy the Next.js app as a static export served by Cloudflare
Workers Static Assets or Firebase Hosting. Use the Firebase Web SDK directly for
Auth and Firestore.

**Why:** The project started on Firebase Spark and Cloudflare free tiers. Static
assets avoid a paid runtime, keep the offline shell simple, and match the
occasional/end-of-day usage pattern.

**Consequence:** There is no SSR, no Next API route, and no Cloud Functions. All
authorization is in Firestore rules or the separate trusted service. A feature
that needs a server runtime requires a new hosting decision. Local `npm run dev`
still uses the normal Next server, but that is not the deployed shape.

**Status:** Settled.

## ADR-02 — Firestore rules are the authorization boundary

**Decision:** Enforce clinic membership, role, ownership, invitation, schema, and
audit rules in `firestore.rules`. Hiding UI is not authorization.

**Why:** With a client-side app, rules are the only enforcement point the browser
cannot bypass.

**Consequence:** Every new collection or write path needs rules and negative
tests. Rules cannot hide individual fields, so owner-only data lives in separate
collections. Rules also cannot iterate arbitrary lists, which motivates ADR-04.
Older rules backups are not safe rollback targets because they may reopen the
invitation-verification flaw.

**Status:** Settled.

## ADR-03 — One canonical membership plus a user-side clinic index

**Decision:** Store clinic membership at
`clinics/{clinicId}/members/{uid}` and a picker index at
`users/{uid}/clinics/{clinicId}`. Clinic creation and invite acceptance write both
atomically.

**Why:** The clinic-side path is the authorization source; the user-side path
makes the clinic picker efficient without a collection-group scan.

**Consequence:** A partial write is a bug. Rules verify the pairing. Connected
entry independently verifies canonical membership and role; the index is not
an authorization source. Backups and migrations must account for the index;
the clinic JSON export does not include it.

**Status:** Settled.

## ADR-04 — A trusted Node service for lot allocation and payroll

**Decision:** Use the Cloud Run service `vetcloudpro-inventory` for operations
that need arbitrary multi-document reads, list iteration, or cross-document
transactions: lot-tracked stock, catalog-backed treatment visits, billing
operations that move stock, and payroll.

**Why:** Firestore rules cannot loop over an arbitrary list or safely coordinate
lot allocation, stock decrement, billing, and audit in one place. A server with
the Admin SDK can enforce the invariant atomically.

**Consequence:** The service bypasses rules, so it must verify the Firebase token,
clinic membership, role, request shape, body size, and idempotency itself. It
must stay private until the connectivity decision is approved. The old
`00001-khl` revision predates fixes and is not a rollback target. Non-lot,
notes-only workflows can still run without the service.

**Status:** Settled; production connectivity is provisional.

## ADR-05 — Two-role model with a legacy-role migration

**Decision:** Normalize application roles to `owner` and `member`. Accept stored
`editor` and `viewer` values and map them to `member` during the migration.

**Why:** The earlier owner/editor/viewer model did not match real clinic
responsibilities and created a false expectation that `viewer` was read-only. The
current model keeps one writable member role and one owner role.

**Consequence:** The rules helper currently accepts all four stored values as
writable. Existing Viewers become writable Members. Pending Viewer invitations
must be revoked or reissued as Member invitations. Rules, Worker, app, and
invitations must move together. Do not describe `viewer` as read-only until the
migration is complete and the rules are tightened.

**Status:** Provisional migration; release gate.

## ADR-06 — Append-only billing entries with derived balances

**Decision:** Record charges, payments, settlements, corrections, and reversals
as append-only `billingEntries`. Derive the balance and reconcile it; do not
hand-edit the patient balance as the primary record.

**Why:** A mutable balance cannot explain how it changed. Clinic staff need to
distinguish charges, collected money, outstanding balance, and corrections.

**Consequence:** Corrections add records; they do not delete or overwrite. A
cleared balance is not proof of collection. Stock-linked reversals restore stock
only with a confirmed physical return. Retries use operation IDs. Receipt history
is not approved for the production pilot.

**Status:** Settled; production receipt flag disabled.

## ADR-07 — Append-only payroll ledger with a hash chain

**Decision:** Keep payroll periods, payout limits, and an append-only
hash-chained ledger. Payroll administration is owner-only: periods, approvals
and previews, advances, payouts, reversals, and corrections require the clinic
Owner in the app, Firestore rules, and the trusted service. Members retain staff
roster access. Post money movements through the trusted service. A closed period
stays closed except for a narrow reversed-payout correction.

**Why:** Payroll is the highest-consequence financial workflow. Rewriting or
deleting entries would destroy the audit trail.

**Consequence:** Corrections require a reason and preserve the original. Advances
and deductions remain distinguishable. Pay rates, compensation snapshots, and
payroll administration data are not readable by members. Member reports, exports,
and service responses exclude or deny them. Legacy payroll data requires
reconciliation before switching a clinic. Accounting policy is an external
decision, not something the code can assume.

**Status:** Settled; payroll review and policy approval are release gates.

## ADR-08 — Metadata audit with external checkpoints

**Decision:** Enforce a head/event audit protocol for audited collections. Keep
audit metadata immutable. Offer an external Ed25519 checkpoint tool for
independent verification.

**Why:** Rules can block client edits and deletes, but project administrators can
bypass rules. Metadata plus external checkpoints gives tamper evidence without
storing full clinical snapshots.

**Consequence:** Audit cannot reconstruct every prior clinical note. Checkpoints
cannot recover events removed before the first trusted capture. Hosted
collection, custody, retention, and scheduling are not implemented. Do not claim
the audit is a complete medical or financial history.

**Status:** Settled; hosted checkpoint operation deferred.

## ADR-09 — Private R2 images with signed URLs, deletion disabled

**Decision:** Store patient images in a private R2 bucket behind a Worker that
checks Firebase membership and issues short-lived signed URLs. Disable object
deletion.

**Why:** Base64 images inside Firestore documents hit the 1 MiB document limit
and make records heavy. A private bucket with membership checks is safer than a
public URL. Deletion is unsafe without reference-aware cleanup.

**Consequence:** Removing an image from a patient document leaves an orphan
object. JSON backups contain keys, not bytes. Full-bucket backup and a
reference-aware cleanup process are outstanding. Signed URLs remain valid until
expiry even after membership revocation.

**Status:** Settled; full-bucket recovery and cleanup are gates.

## ADR-10 — No offline clinical write queue

**Decision:** Keep sessions memory-only by default. Allow an explicitly trusted
device to cache read-only records. Do not queue clinical, inventory, billing, or
payroll writes offline.

**Why:** Offline writes need conflict resolution, revision policy, and a safe
replay design. A naive queue can duplicate stock, money, or clinical events.

**Consequence:** Writes require a connection. Cached data can be incomplete or
stale and must be labelled. Device clearing must report failure honestly. Adding a
write queue is a new product and safety decision, not a UI enhancement.

**Status:** Settled.

## ADR-11 — Demo workspace is permanently offline

**Decision:** Keep `demo-clinic` isolated from Firebase and R2, with session-only
memory and fictional records.

**Why:** The project needs a reliable demonstration and test surface without
credentials, network, or live data.

**Consequence:** Demo changes disappear on reload. Demo mode must never be used
to infer live persistence or authorization behaviour. Tests that need real
Firebase behaviour use emulators or the isolated staging project.

**Status:** Settled.

## ADR-12 — Provider-agnostic AI, disabled in production

**Decision:** Let a clinic owner configure any supported AI provider with a
browser-local key. Keep clinical AI analysis as an explicitly labelled demo.
Lock AI off in the production build. Keep the assistant's execution path
proposal-only and unshipped.

**Why:** Clinical AI is a safety and privacy decision, not a generic feature. A
provider-agnostic client avoids locking the clinic to one vendor. Browser-local
keys avoid storing provider secrets in Firestore.

**Consequence:** The provider connection test is not clinical analysis. The local
assistant and deterministic briefing are not a live model integration. Do not
claim AI diagnosis, treatment recommendation, or autonomous execution. Enabling
AI for a pilot requires separate clinical, privacy, and owner approval.

**Status:** Settled; AI activation deferred.

## ADR-13 — Isolated staging for rehearsals; legacy staging is not isolated

**Decision:** Use `vetcloudpro-staging-6f819b` for hosted rehearsals. Treat the
legacy `vetcloudpro-staging.jmferrari16.workers.dev` site as a shared-backend
test site that must be retired or isolated.

**Why:** The legacy site targets the production `vetcloudpro` project. Using it
for realistic rehearsal risks production data and gives false confidence about
isolation.

**Consequence:** Fictional records only on both. The legacy site must be removed
from production allowlists before public invocation or pilot publication. The
pilot hostname is not a staging site.

**Status:** Settled; legacy isolation is a gate.

## ADR-14 — Recovery is an independent, owner-signed workstream

**Decision:** Treat backup and restore as a separate workstream with its own
owner. Use native Firestore protection plus an independent encrypted copy of
Firestore, Auth material, and R2 objects. Rehearse restore into an empty
destination. Do not duplicate the work from the release session.

**Why:** A deployment rollback does not restore lost data. A backup that has
never been restored is not proven. Separating ownership prevents conflicting
exports and copies.

**Consequence:** Production recovery remains blocked until the first native
backup is `READY`, the independent set is verified, Auth recovery is proven, the
full bucket is copied, and a restore drill passes. RTO/RPO must be measured, not
assumed. See [`../RECOVERY-REHEARSAL.md`](../RECOVERY-REHEARSAL.md).

**Status:** Settled; production sign-off open.

## ADR-15 — Approval-gated production changes, provisional release

**Decision:** Require explicit owner approval for deployment, rules publication,
IAM, allowlists, role migration, real data, payroll policy, recovery, spending,
and destructive cleanup. The [conditional development freeze](acceptance.md)
pins the locally verified candidate; formal source acceptance and production
authorization are separate decisions.

**Why:** The system handles clinic records, money, and payroll. A passing build is
not authorization, and a local test is not production evidence.

**Consequence:** Agents and maintainers must stop at the gates in
[`production.md`](production.md#owner-approval-gates). Do not infer approval from
a prior session, a green test, or an existing deployment. Document the exact SHA,
artifact, environment, and evidence for every change.

**Status:** Settled.

## ADR-16 — Exclude scheduling from production v1

**Decision:** The clinic owner excluded appointment and follow-up scheduling
from production v1. `build:production` disables scheduling alongside the
existing AI lock. Scheduling-enabled builds retain the workflows for staging
and QA.

**Consequence:** The production workspace omits appointment and follow-up
views and reads, including the separate completed-appointments report section.
Saved clinical visits and pending visit billing remain available. Existing
appointment records, authorization rules, and treatment links are retained.

**Status:** Settled for production v1. Any later activation needs a new
clinic-owner decision.
