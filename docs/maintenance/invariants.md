# Critical invariants

These are the rules that keep clinic data trustworthy. They are not style
preferences. If a change would weaken one, stop and get explicit owner approval.

The labels match [`status.md`](status.md): an invariant can be verified in source
and tests while the matching production gate is still open.

## Authorization and roles

- **Firestore rules are the access-control boundary.** Hiding a button, tab, or
  route is not authorization. Every new read or write path needs a rule and a
  negative test.
- **Canonical membership is `clinics/{clinicId}/members/{uid}`.** The user-side
  index `users/{uid}/clinics/{clinicId}` is a convenience mirror. Clinic creation
  and invitation acceptance write both atomically.
- **Invitations require a verified email.** An invitee may read, claim, and
  accept only the invitation matching their own `email_verified` address. Do not
  restore older permissive rules to unblock a UI; they reopen an admission flaw.
- **One owner per clinic; ownership transfer is atomic.** Do not transfer
  ownership to an administrative login, create a second owner by hand, or delete
  the sole owner account. Any transfer needs a separate, explicit instruction.
- **Owner-only data lives in owner-only collections.** Rules cannot hide a field
  inside a document the member can read. Pay rates, frozen compensation snapshots,
  payroll periods, payout limits, payroll summaries, reservations, the ledger,
  and ledger metadata therefore use separate owner-only collections and checks.
  Both Owners and Members can read general `auditHeads` and `auditEvents`
  metadata through the membership rules.
- **Current roles are transitional.** Source normalizes to `owner` and `member`;
  stored `editor` and `viewer` normalize to `member`. The current rules helper
  accepts all four values as writable. Do not describe `viewer` as read-only, and
  do not change role semantics in only one of: rules, Worker, app, pending
  invitations. They must move together.
- **The trusted service is not a substitute for rules.** Admin SDK access
  bypasses Firestore rules; the service must verify the token, clinic membership,
  and operation shape on every request.
- **The demo workspace is isolated.** `demo-clinic` must never read or write
  Firebase or R2. Demo edits are session-only and disappear on reload.
- **Staging is not production.** The legacy shared staging site still targets the
  production Firebase project. Use fictional records only until it is retired or
  isolated. The isolated preview is the correct hosted rehearsal target.
- **Secrets stay out of Git and chat.** The Firebase web config is public by
  design; provider keys, service-account keys, `IMAGE_TOKEN_SECRET`, Auth hashes,
  backup manifests, and patient data are not. Never reproduce a historical key.
- **Signed image URLs are bearer links.** Membership revocation does not
  invalidate an already-issued URL before its 15-minute expiry. Plan for that.
- **CORS uses exact origins.** No wildcard or reflective `Access-Control-Allow-Origin`.
  The trusted service and image Worker each allow one exact app origin.

## Audit and history

- Audited clinical collections are `patients`, `inventory`, `consultations`, and
  `appointments`, plus staff/payroll configuration changes. Writes use the
  head/event protocol: an immutable `auditEvents` record and a monotonic
  `auditHeads` pointer in the same transaction as the change.
- **Audit events are append-only and readable by clinic members.** Rules deny
  update and delete, and allow Owners and Members to enumerate the audit through
  their clinic membership. Hard deletes of clinical, billing, or payroll records
  are denied.
- **Audit is metadata, not a content snapshot.** It records actor, time, action,
  entity, and revision. It cannot reconstruct every prior version of a clinical
  note. Project administrators can bypass rules.
- **Corrections preserve the original.** Clinical corrections, billing reversals,
  and payroll reversals add records; they do not overwrite history.
- **Recorded time and occurred time are distinct.** Backdated visits and
  appointments store the staff-entered occurrence time separately from the
  server-recorded/audit time. Never present a backdated event as if it was entered
  earlier.
- **Checkpoints are external evidence.** The Ed25519 checkpoint tool detects
  later changes to records covered by a trusted capture. It cannot recover events
  removed before the first trusted capture. Hosted collection, custody,
  retention, and scheduling are not implemented.

## Inventory and stock

- **Stock is the catalog's total on hand**, including expired, held, and
  quarantined units. Dispensable quantity is a separate calculation used for
  alerts and reorder decisions.
- **Never allow negative stock.** Rules and the trusted service must reject it.
- **Direct client stock writes are not the normal path.** Lot-tracked clinics and
  catalog-backed treatment visits go through the trusted service. The rules
  reject direct client creation of catalog-backed visits regardless of
  `inventoryLotsEnabled`.
- **Lot allocation is FEFO.** First-expired, first-out within a clinic, using
  Manila expiry days. Expired or held units are not dispensable.
- **Operations are idempotent.** Receipts, dispenses, billing charges, returns,
  and payroll postings carry an operation ID. A retry must return the original
  result and must not duplicate stock, money, or ledger entries.
- **Returns restore the original allocation when provenance exists.** A return
  without recoverable provenance enters a separate held lot. A combined billing
  reversal uses the same return record and cannot restore the units twice.
- **Prices are snapshotted on charge lines.** Changing a catalog price must not
  rewrite past bills.
- **Deleting a stocked SKU retires it; it does not erase history.** A return
  against a deleted SKU is recorded against the retired catalog code. Retired
  stock may be counted and reconciled but not sold, dispensed, received as a new
  delivery, or released from hold.
- **Count corrections require a reason and audit.** A correction rebuilds the
  catalog total from lot balances and is recorded in the operation and inventory
  audit trail.
- **The legacy two-move limit is real.** Firestore rules cannot iterate an
  arbitrary `stockMoves` list. Legacy clinical writes are bounded to two stock
  moves, and the trusted action constructs both the treatment lines and the moves.
  Do not let untrusted code write consultations directly.
- **Expiry review is Manila-based.** It covers expired stock, stock expiring
  today, and stock expiring in the next seven Manila days. If lot detail cannot be
  read, fall back to the catalog summary so an expiry is never hidden.
- **Clinic JSON backup is paged, not point-in-time.** Use a provider backup for a
  pre-activation recovery copy.

## Billing and payments

- **The balance is derived, not hand-edited.** Opening balance + corrections +
  charges − payments − settlements + reversals must reconcile. `Check ledger
  balance` is a read-only check, not proof against tampering.
- **Billing entries are clinic- and patient-scoped and append-only.** Preserve
  the original entry, amount, method, reference, actor, and time.
- **A cleared balance is not proof money was collected.** `Mark paid in full` is
  an unitemized settlement; it is not a payment receipt and is not counted in
  daily collections. Use it only when the outstanding balance was actually paid.
- **Reversal is not a refund.** A reversal records the mistake and reason. It does
  not move money. A stock-linked charge reversal restores stock only when the
  original quantities were physically returned and the user confirms it.
- **Payments are idempotent.** On an uncertain response, retry the same review /
  operation ID. Never re-enter a payment just because the response was lost; check
  billing history first.
- **The production pilot does not enable receipt history.** `build:production`
  forces `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`. Do not publish the matching rules
  and claim receipts are approved without the separate decision.
- **End-of-Day Close never locks a day.** It is a report. Collections use the
  received date and exclude reversed payments and unitemized settlements;
  outstanding balances are current, not historical.
- **Do not claim tax, receipt, or accounting compliance.** The app records clinic
  activity; it is not a certified accounting system.
- **Currency is `PHP` in generated PDFs** unless font support is deliberately
  changed.

## Payroll

- **Payroll money moves through the authenticated `/payroll` route.** Firestore
  stores the append-only ledger, payout limits, and period-close summary. Direct
  client writes to money records are denied by rules.
- **The ledger is hash-chained.** Do not rewrite, reorder, or delete entries.
  Verification recomputes the chain.
- **A closed period stays closed.** A reversed payout may reopen only the reversed
  cash amount and its original advance deduction for a narrowly scoped,
  reason-bearing correction. It is not a general reopening; use a new period for
  new pay.
- **Advances and deductions remain distinguishable.** Payments apply to the oldest
  outstanding advance first; reversals restore the original allocations.
- **Payroll administration is owner-only.** Members retain staff roster access and
  ordinary clinic work. Pay rates, pay basis, frozen gross compensation, payroll
  periods, approvals and previews, advances, payouts, reversals, corrections,
  payout limits, summaries, reservations, ledger, and ledger metadata are
  owner-only in the app, Firestore rules, and the trusted `/payroll` service.
  Member-accessible reports, JSON exports, and service responses omit or deny
  compensation and payroll-administration data. Audit metadata remains readable to
  members but records only actor, time, action, entity, and revision — never a
  rate, gross, or amount.
- **Accounting policy is an external decision.** Written clinic approval is
  required for closed-period correction policy. Do not infer it from code.
- **Reconcile legacy data before switching a clinic.** Back up ledger, limits,
  summaries, and reconciliation documents. The old ledger did not identify salary
  deductions, so their historical amounts cannot be inferred.

## Patient images and documents

- **The R2 bucket is private.** Nothing is served from a public bucket URL.
- **Deletion is disabled.** `DELETE /file` returns 405. Do not re-enable it
  without a reviewed, reference-aware cleanup process rehearsed on a backed-up
  test clinic.
- **Uploads are constrained.** Owner/member/editor only; JPEG/PNG/WebP magic
  bytes; 5 MB cap; signed URLs expire in 15 minutes.
- **Client-side URL filtering is defense-in-depth.** It accepts raster base64
  data URLs or credential-free HTTPS image URLs, adds `no-referrer`, and checks
  signed-URL origin and key. It is not the access-control boundary.
- **A JSON clinic backup contains R2 keys, not image bytes.** Keep a separate,
  access-controlled image backup. Referenced-image tools do not capture orphans;
  use the full-bucket tool for a complete set.
- **Firestore document size is bounded.** Compress images and enforce
  `MAX_PATIENT_DOC_BYTES` (900 KB) before every patient write.

## Offline and device behaviour

- **Default sessions are memory-only.** Only an explicitly trusted device keeps a
  read-only cache.
- **There is no offline write queue.** Clinical, inventory, billing, and payroll
  writes require a connection and the trusted path.
- **Clearing device data must be honest.** The IndexedDB cleanup deadline is ten
  seconds. A blocked deletion reports failure and asks the user to close other
  tabs; it must not claim the data was erased. The SDK may finish deletion later.
- **Confirmed membership revocation invalidates the open workspace.** A
  server-confirmed removal (index or canonical membership deletion, or a
  membership rules denial) invalidates outstanding requests and clears the
  affected clinic's application state and in-memory receipt recovery. This
  returns to the picker without draft confirmation, even if browser storage
  fails. Cached snapshots and transient listener errors do not revoke access.
- **Connected entry requires canonical membership.** The picker and workspace
  entry confirm membership and role with the server, including after reload
  and reinvitation. A stale index or an unwritable revocation marker cannot
  override the connected result. Only trusted devices can enter from cache
  while offline, and a known revocation blocks that clinic. If browser storage
  is unavailable, an in-memory revocation marker may be lost on reload and a
  stored marker may fail to clear after access is restored. Revocation does
  not erase Firestore's IndexedDB cache or guarantee removal of persisted
  receipt recovery. A disconnected device cannot learn new server revocations.
- **Old requests must not repopulate a new session.** Late mutations, searches, or
  lookups after clinic switch, logout, or wipe are rejected. Keep the scope guards.
- **Cached data can be incomplete or stale.** Show that state; never present it as
  a complete clinic total.

## Change-control invariants

- One branch and one worktree per task; no direct work on a shared integration
  branch.
- No deployment, rules publication, IAM change, allowlist change, data migration,
  restore, or destructive cleanup without the approvals in
  [`production.md`](production.md#owner-approval-gates).
- No "temporary" relaxation of rules, CORS, verification, deletion, or audit to
  make a test pass. Fix forward.
- Update the matching test and this handbook in the same change.
