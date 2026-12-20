# Final v1 integration acceptance record

> **CONDITIONAL GO for development freeze (re-pinned 2026-12-20).** Exact-SHA
> remote CI (`Verify application`), local Windows verification, and the exact
> end-to-end Chromium/emulator delayed-membership-response race check passed on
> the re-pinned candidate below (Dec 3 `cdc727a` baseline + Hybrid Clinic Daybook
> UI + approved UX Audit Batches A–C + expanded CI workflow + end-of-day test
> alignment). **Formal source acceptance and production authorization are pending.
> Production cutover and real clinic data remain blocked.**

## Purpose and boundary

Use this record for final v1 **source acceptance**: identifying the integrated
source snapshot, recording CI for that exact commit, and attaching the required
treatment and payroll acceptance evidence.

The conditional freeze pins the locally verified application snapshot for
handoff and sign-off. Future development may continue separately. A change to
the v1 application candidate before deployment approval requires a replacement
record and evidence for the new integrated SHA. The documentation-only handoff
commit records this evidence; it is not the application SHA under verification.

**Production deployment approval is separate. This record does not authorize
production deployment.** Deployment, rules/index
publication, IAM and allowlist changes, role migration, activation, and use with
real clinic data remain subject to the independent gates and owner approvals in
[`production.md`](production.md) and the ordered
[production cutover runbook](../PRODUCTION-CUTOVER.md). Completing this record
does not close those gates.

Do not copy secrets, credentials, patient data, or private recovery material into
this record. Link to access-controlled evidence by its approved identifier or
location; record only the minimum result summary needed for durable review.

## Source acceptance

| Field | Record |
| --- | --- |
| Acceptance state | **Pending** — conditional development freeze only |
| Candidate lineage | Session 39 `staging-acceptance` integration and Session 46 (`cdc727a`) baseline, followed by Hybrid Clinic Daybook UI (`23e0143..1cdef89`), approved UX Audit Batches A–C and Daybook verification fixes (`4f3feda..de36096`), CI workflow expansion (`2f9869c`), and end-of-day test alignment (`70ad3b1`) |
| Full application candidate SHA | `70ad3b12426577116592d3cd559bf5047bd6e7a7` |
| Application candidate Git tree | `5ffc90e4fb3bd16f82e8d79621ab1e8fa6c979e5` |
| Integration / conditional freeze date | 2026-12-03 (Session 39); re-pinned 2026-12-20 |
| Candidate verification update | 2026-12-20 |
| Acceptance owner / formal decision reference | Release owner; written decision and evidence references pending |
| Scope and limitations | Local fictional verification and focused independent review; see [verification evidence](verification-v1.md) and [limitations](#limitations) |
| Approved production exceptions | None recorded here; Option C remains a recommendation pending written approval |

The integration started from `6a165cf15341d97ac11effc0f61c84fb0676ca0d`.
The six included branch tips below are ancestors of the application SHA.
`ff2d511` already includes the daily-use work, so that history was merged once.

| Scope | Included commit |
| --- | --- |
| Payroll integrity and Owner-only authorization | `8f921416e336cc56c41ee46097a9b900e4b59771` |
| Daily-use safeguards | `fd52ab8f8ddd8296b73ff1a6eeb562ec74903aa8` |
| Logout draft protection | `ff2d511993061430a7e464abcb3ea16dcfdeeaa5` |
| Staff-facing assessment corrections | `9b62592ca1918d8bbbb1e170ca2aab71fbdb6d9f` |
| Membership revocation and corrections | `72257ad8a9e104b45b39a6035c53731bc823bf15` |
| Maintenance handoff preparation | `22203348ee8a82caa9688a75c29961013aec48d1` |
| Prior Session 46 freeze baseline | `cdc727ad686074e371fa6ae011bd8d91e3e61148` |
| Hybrid Clinic Daybook UI and styling integration | `1cdef894facd361cdf2032785bd5c9ae66b3c066` |
| Approved UX Audit Batches A–C, contrast/mobile fixes, and Daybook test alignment | `de36096b8f51920838e0ee3ac1aa7ca7c92b2eb0` |
| CI workflow expansion (Verify application) | `2f9869ce1cb498430f73ec7a2106d276247dfa29` |
| End-of-day duplicate-row assertion aligned with Daybook collections total | `70ad3b12426577116592d3cd559bf5047bd6e7a7` |

## Independent review and integration corrections

- A fresh reviewer examined `3a6642f..72257ad`. On `72257ad`, 75 marker and
  mutation-scope tests passed. The corrected harness used the real marker and
  receipt-recovery modules and showed teardown on storage failure: return to
  the picker, clear in-memory receipt recovery, reject a late write callback
  and allow entry to another clinic. The reviewer did not run browser/emulator
  tests; Session 39 ran those on the integrated candidate.
- The reviewer found two gaps. **High:** a connected reload could offer or open
  a clinic using an unmarked stale index before the revocation listener ran.
  Server rules still denied unauthorized reads and writes, but trusted cached
  data could appear. **Medium:** a readable but unwritable stored revocation
  marker could block entry after successful reinvitation. The integration
  requires server-confirmed canonical membership and role before connected
  picker/workspace entry, and lets confirmed reinvitation reopen the clinic
  despite a stale marker. The integrated regressions exercise stale index
  rejection on fresh connected load, actual invitation acceptance in Chromium,
  failed marker writes, and another authorized clinic remaining usable offline
  in read-only mode.
- Integration conflicts preserved Owner-only payroll and compensation, Members'
  ordinary clinic operations, roster management and general audit metadata,
  and explicit unknown historical compensation and unverified opening
  balances. User-initiated logout protects unsaved drafts; revocation, device
  clearing and forced invalidation bypass confirmation and invalidate stale work.

## Limitations

- A disconnected device cannot learn new membership revocations. Only trusted
  devices may enter from cache offline; a known revocation blocks that clinic
  when its marker is available. Unavailable browser storage can lose a marker
  on reload or leave an old marker after reinstatement. Connected entry always
  confirms canonical membership and role with the server.
- Revocation clears scoped application state and in-memory receipt recovery.
  Firestore IndexedDB is SDK-managed; revocation is not cache erasure and does
  not guarantee persisted receipt recovery is removed. See the
  [offline invariants](invariants.md#offline-and-device-behaviour).
- Windows local builds, emulators and Chromium exercised fictional data. The
  final serial browser run passed after earlier fixture races and reconnect
  timeouts. The production-locked export used placeholder origins. Linux
  remote CI, exact-candidate hosted rehearsal and live cutover were not verified
  by Session 39. See [production gates](production.md#release-gates).
- Session 46 passed the controlled race regression and independent cross-tab
  storage ordering checks. On 2026-12-20, the exact end-to-end
  delayed-membership-response race in Chromium with Auth and Firestore emulators
  passed against unmodified `70ad3b12426577116592d3cd559bf5047bd6e7a7` (two tabs
  in a shared browser context, trusted-device mode, delayed real server-confirmed
  membership response, cross-tab revocation, offline delivery, blocked offline
  retry, and reinstatement recovery). No new implementation defect was identified.
  See [re-pinned candidate evidence](verification-v1.md#re-pinned-v1-candidate-evidence-2026-12-20).

Do not mark the source snapshot **Accepted** until CI is green on the exact full
SHA, the treatment boundary acceptance is recorded, and both payroll review and
written clinic accounting-policy approval are recorded.

## Required evidence

For each row, record the actual command or evidence item, outcome, environment,
date, and a durable evidence reference. Use `Pending` until evidence exists.

| Evidence item | Required result | Outcome, environment, date, evidence reference |
| --- | --- | --- |
| Remote CI for the application candidate | Green on the **same full SHA** recorded above | **Passed**, 2026-12-20, GitHub Actions `ubuntu-latest` (Node 24.22.2, Java 21), 7m13s — [Verify application run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204), `headSha` `70ad3b12426577116592d3cd559bf5047bd6e7a7` |
| Treatment boundary evidence | Direct client catalog-backed visit creation is rejected when the lot flag is absent, false, and true; the trusted path works in lot mode | **Passed locally**, 2026-12-03 and re-verified 2026-12-20 locally and in CI on `70ad3b12426577116592d3cd559bf5047bd6e7a7` via `test:rules` and `test:inventory-lots` (Firestore rules and trusted service emulators); see [evidence and commands](verification-v1.md) |
| Treatment owner/reviewer sign-off | Explicit acceptance of the treatment boundary and its evidence | **Pending** |
| Payroll owner review | Explicit review acceptance, separate from deployment approval | **Pending** |
| Clinic accounting-policy approval | Written approval for closed-period corrections; record separately from payroll review | **Pending** |
| Other agreed local checks | Record each agreed check and any skipped check with a reason | 2026-12-20 on `70ad3b12426577116592d3cd559bf5047bd6e7a7`: local `billing-reconciliation`/`billing-workflow`/`end-of-day-workflow` 23/23 passed; prior local Windows `tsc --noEmit`, `lint --max-warnings=1`, added unit/value/PDF suites, `build:staging`/`build:production`/`build:inventory-lots` (clean, no `theme.css` error), 35 added Playwright browser tests, and 4 sequential emulator suites passed on `2f9869c`, and all CI checks passed on `70ad3b1`; see [re-pinned candidate evidence](verification-v1.md#re-pinned-v1-candidate-evidence-2026-12-20). |
| Exact Chromium/emulator delayed-membership-response race | Verify the original end-to-end scenario | **Passed locally**, 2026-12-20, Windows, Chromium + Firestore/Auth emulators (`demo-vetcloud-rules`) on unmodified `70ad3b12426577116592d3cd559bf5047bd6e7a7` (standalone scratch harness, 1/1 passed in 10.6s, zero page errors). Verified delayed server-confirmed positive response could not override newer cross-tab revocation, offline retry stayed closed, and fresh online confirmation after reinstatement restored entry. |

## Final decision

- **Source acceptance decision and date:** **Pending** release-owner decision.
- **Unresolved conditions:** treatment sign-off, payroll sign-off, and separate
  written clinic accounting-policy approval for closed-period corrections.
  Exact-SHA remote CI passed in
  [run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204)
  and the exact Chromium/emulator delayed-membership-response race passed locally
  on 2026-12-20 for `70ad3b12426577116592d3cd559bf5047bd6e7a7`. Record the
  approver, date, scope and durable evidence reference for each remaining sign-off.
- **Next action:** collect treatment sign-off, payroll sign-off, and separate
  written clinic accounting-policy approval before recording the formal
  release-owner decision for `70ad3b12426577116592d3cd559bf5047bd6e7a7`.

An incomplete row, missing attachment, failed check, or unapproved exception
keeps source acceptance pending. A local pass is not a live pass, and a CI result
for a different SHA does not accept this source snapshot.

## Record the formal decision

Once exact-SHA CI and the required sign-offs are recorded:

1. Record the release owner's decision, date, scope and evidence references
   against the verified application SHA. Keep the documentation commit distinct.
2. Update [`status.md`](status.md) and the concise status summary in
   [`../../AGENTS.md`](../../AGENTS.md) to match the recorded source-acceptance
   result. Do not infer production readiness from source acceptance.
3. Update [`production.md`](production.md) and
   [`../PRODUCTION-CUTOVER.md`](../PRODUCTION-CUTOVER.md) only with evidence for
   their respective release or live gates. Keep deployment approval and all
   outstanding gates explicit.
4. Reconcile [`architecture.md`](architecture.md) only if the accepted
   integration changed architecture, data contracts, commands, or environments.
   Preserve dated session evidence in historical handoffs; add a superseded
   notice rather than rewriting old results.
