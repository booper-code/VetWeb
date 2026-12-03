# Final v1 integration acceptance record

> **Record status: PENDING.** This template is not evidence that final integration,
> CI, review, or sign-off has completed. Fill it only from evidence for the final
> integrated source revision.

## Purpose and boundary

Use this record for final v1 **source acceptance**: identifying the integrated
source snapshot, recording CI for that exact commit, and attaching the required
treatment and payroll acceptance evidence.

Development freeze acceptance means the named source snapshot is accepted as a
handoff baseline. It does not permanently freeze development, prohibit later
changes, establish production readiness, or authorize production deployment. A
later change to the v1 release candidate before deployment approval requires a
replacement record for its new integrated commit. This candidate-control rule
does not freeze future development.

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
| Acceptance state | **Pending** — `Pending / Accepted / Rejected / Deferred` |
| Accepted integration branch | **Pending** |
| Full integrated commit SHA | **Pending** — record the full 40-character commit SHA; do not infer it from a candidate or abbreviated log |
| Integration / decision date | **Pending** |
| Acceptance owner / reviewer | **Pending** |
| Decision reference (issue, signed record, or equivalent) | **Pending** |
| Scope accepted and known limitations | **Pending** |
| Exceptions and rationale | **Pending** — write `None` only after review |

Do not mark the source snapshot **Accepted** until CI is green on the exact full
SHA, the treatment boundary acceptance is recorded, and both payroll review and
written clinic accounting-policy approval are recorded.

## Required evidence

For each row, record the actual command or evidence item, outcome, environment,
date, and a durable evidence reference. Use `Pending` until evidence exists.

| Evidence item | Required result | Outcome, environment, date, evidence reference |
| --- | --- | --- |
| CI for final integrated commit | Green on the **same full SHA** recorded above | **Pending** |
| Treatment boundary acceptance | Direct client catalog-backed visit creation is rejected when the lot flag is absent, false, and true; the trusted path works in lot mode | **Pending** |
| Treatment owner/reviewer sign-off | Explicit acceptance of the treatment boundary and its evidence | **Pending** |
| Payroll owner review | Explicit review acceptance, separate from deployment approval | **Pending** |
| Clinic accounting-policy approval | Written approval for closed-period corrections; record separately from payroll review | **Pending** |
| Other agreed source-acceptance checks | Record each agreed check and any skipped check with a reason | **Pending** |

## Final decision

- **Source acceptance decision:** **Pending**
- **Decision date and approving owner:** **Pending**
- **Unresolved source-acceptance conditions:** **Pending**
- **Handoff notes for the next maintainer:** **Pending**

An incomplete row, missing attachment, failed check, or unapproved exception
keeps source acceptance pending. A local pass is not a live pass, and a CI result
for a different SHA does not accept this source snapshot.

## After final integration

Once integration evidence exists:

1. Complete this record with the accepted full SHA, branch, exact-SHA CI result,
   required reviews, decision date, and evidence references.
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
