# Final v1 Handoff Documentation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prepare the existing maintenance handbook for a model-independent final v1 handoff without asserting unverified integration or production outcomes.

**Architecture:** Add one durable source-acceptance template under `docs/maintenance/`, then link and clarify existing maintainer and release entry points. Keep production cutover evidence in its existing runbook.

**Tech Stack:** Markdown documentation only.

**Spec:** [Final v1 handoff documentation design](../specs/2026-12-03-final-v1-handoff-design.md)

## Global Constraints

- Documentation-only; no application changes, builds, emulators, production access, deployment, or push.
- Do not invent a final SHA, claim pending verification passed, or declare development frozen.
- A development freeze/source acceptance is not production deployment approval.
- Preserve dated evidence in the historical handoff; clarify its status with a banner.

## Review Focus

- Pending SHA, CI, sign-offs, test results, and deployment fields remain explicitly pending.
- No source-acceptance wording implies production approval or a permanent development freeze.
- Existing dated handoff evidence and dated live-state snapshots are not silently rewritten.
- New relative links resolve and the edits do not duplicate cutover procedures.

---

### Task 1: Add the source-acceptance record and handbook links

**Files:**
- Create: `docs/maintenance/acceptance.md`
- Modify: `docs/maintenance/README.md`
- Modify: `docs/maintenance/status.md`
- Modify: `docs/maintenance/production.md`
- Modify: `AGENTS.md`

- [x] Add an unfilled record template for accepted source SHA/branch, CI on that
      exact SHA, test evidence and limits, treatment acceptance, payroll review
      and written accounting-policy approval, decision, exceptions, and evidence
      locations. Mark each unrecorded result pending.
- [x] State that development freeze/source acceptance records a handoff snapshot;
      it neither freezes future development nor authorizes production deployment.
- [x] Link the template from handbook navigation, status, production release
      acceptance, and the root maintainer entry point.

### Task 2: Clarify root onboarding, historical status, and cutover boundary

**Files:**
- Modify: `README.md`
- Modify: `docs/CURRENT-HANDOFF.md`
- Modify: `docs/PRODUCTION-CUTOVER.md`

- [x] Add a concise, model-independent README link to the maintenance onboarding
      page while retaining the labeled historical boilerplate.
- [x] Add a prominent historical/superseded notice to the current handoff that
      directs readers to the maintenance status and cutover runbook; preserve its
      dated evidence and deployment snapshot.
- [x] Link the source-acceptance record from the cutover's release-acceptance
      checklist/sign-off, explicitly keeping live deployment approval separate.

### Task 3: Verify documentation and commit

**Files:**
- Review all files changed in Tasks 1–2.

- [x] Verify added relative links resolve, inspect the complete diff, and run
      `git diff --check`.
- [x] Confirm no product commands, test results, final SHA, deployment claims, or
      acceptance outcomes were fabricated.
- [ ] Commit only the documentation changes on the task branch.
