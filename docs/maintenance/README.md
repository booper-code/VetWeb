# VetCloudPro maintenance handbook

This directory is the durable, tool-neutral entry point for maintaining
VetCloudPro. It is written for any competent engineer or coding agent, with any
editor, model, or harness. Nothing here requires a particular AI provider.

The handbook describes how the system works, which rules must not be broken, how
to develop and verify changes, and what still blocks production. It deliberately
links to the existing runbooks instead of copying them.

## How to use this handbook

1. Read the root [`AGENTS.md`](../../AGENTS.md) first.
2. Read [`architecture.md`](architecture.md) to understand the moving parts.
3. Read [`invariants.md`](invariants.md) before changing security, inventory,
   billing, payroll, audit, images, or offline behaviour.
4. Use [`development.md`](development.md) for setup, tests, and worktrees.
5. Use [`production.md`](production.md) before any deployment, migration,
   recovery, or live-data operation.
6. Check [`status.md`](status.md) before describing anything as complete,
   verified, or production-ready.
7. Read [`acceptance.md`](acceptance.md) for the pinned v1 candidate, conditional
   freeze, evidence and remaining source sign-offs. Use the
   [continuation plan](status.md#continuation-plan) to pick up outstanding work.
8. Read [`decisions.md`](decisions.md) before reopening a settled design choice.

## Source-of-truth order

When documents disagree, use this order and then fix the stale document:

1. **Source code, rules, indexes, and tests at the revision in question** for
   what that revision does.
2. **Recorded live evidence** (verified state, ruleset IDs, deployment versions,
   test output) for what is actually deployed.
3. **This handbook** for intent, invariants, and operating procedure.
4. **Focused runbooks** for the detailed procedure they own.
5. **Historical handoffs and planning notes** for context only.

Prose never overrides source, rules, or recorded live evidence. A document that
describes an intention is not evidence that the intention was implemented or
deployed.

## Document map

| Document | Owns | Status |
| --- | --- | --- |
| [`AGENTS.md`](../../AGENTS.md) | Common entry point, non-negotiables, quick commands, approval summary | Authoritative |
| [`architecture.md`](architecture.md) | Runtime topology, code map, data model, environments | Authoritative |
| [`invariants.md`](invariants.md) | Security, inventory, financial, audit, image, and offline invariants | Authoritative |
| [`development.md`](development.md) | Setup, test matrix, Git/worktree procedure, conventions | Authoritative |
| [`production.md`](production.md) | Verified live state, release gates, recovery, approvals, rollback | Authoritative |
| [`decisions.md`](decisions.md) | Architectural decisions and rationale | Authoritative |
| [`status.md`](status.md) | Verified / outstanding / deferred matrix and provisional release status | Authoritative |
| [`acceptance.md`](acceptance.md) | Exact v1 candidate, conditional freeze, integration/review and formal sign-offs | Local evidence recorded; formal acceptance pending |
| [`verification-v1.md`](verification-v1.md) | Local verification, fictional visual evidence and reproduction commands | Recorded evidence |
| [`../PRODUCTION-CUTOVER.md`](../PRODUCTION-CUTOVER.md) | Exact coordinated cutover sequence and sign-off table | Runbook |
| [`../PRODUCTION-DEPLOYMENT.md`](../PRODUCTION-DEPLOYMENT.md) | Artifact build, cost policy, recovery reference | Runbook |
| [`../RECOVERY-REHEARSAL.md`](../RECOVERY-REHEARSAL.md) | Restore rehearsal evidence and operator runbook | Runbook |
| [`../R2-BUCKET-BACKUP.md`](../R2-BUCKET-BACKUP.md) | Full-bucket image backup and verification | Runbook |
| [`../CLINIC-RECOVERY.md`](../CLINIC-RECOVERY.md) | Clinic recovery drill design | Runbook |
| [`../SECURITY-STATUS.md`](../SECURITY-STATUS.md) | Security findings and residual gaps | Runbook |
| [`../TESTING.md`](../TESTING.md) | Detailed suite descriptions and coverage limits | Runbook |
| [`../STAGING.md`](../STAGING.md) | Staging systems and hosted rehearsal procedure | Runbook |
| [`../BILLING.md`](../BILLING.md) | Checkout, payments, reversal, end-of-day close | Feature runbook |
| [`../INVENTORY-LOTS.md`](../INVENTORY-LOTS.md) | Lot tracking, expiry, returns, reconciliation | Feature runbook |
| [`../PAYROLL-INTEGRITY.md`](../PAYROLL-INTEGRITY.md) | Payroll settlement, corrections, reconciliation | Feature runbook |
| [`../IMAGE-BACKUP.md`](../IMAGE-BACKUP.md) | Referenced-image backup and restore-test tools | Feature runbook |
| [`../APPOINTMENTS.md`](../APPOINTMENTS.md) | Appointment and follow-up workflow | Feature runbook |
| [`../PRIVATE-USE.md`](../PRIVATE-USE.md) | Sign-in recovery and access removal | Operations note |
| [`../CURRENT-HANDOFF.md`](../CURRENT-HANDOFF.md) | Session state from 2026-12-02 | Historical evidence |
| [`../CLAUDE-PROJECT-BRIEF.md`](../CLAUDE-PROJECT-BRIEF.md) | Product plan and approval boundaries | Historical planning |
| [`../AI-ACTION-PLAN.md`](../AI-ACTION-PLAN.md) | Proposed controlled AI execution | Design only |
| [`../AI-DEVELOPMENT-HANDOFF.md`](../AI-DEVELOPMENT-HANDOFF.md) | Assistant development history | Historical evidence |
| [`../NEXT-TASKS.md`](../NEXT-TASKS.md), [`../NEXT-FEATURES.md`](../NEXT-FEATURES.md) | Older backlogs | Historical |
| [`../FULL-QA-PLAN.md`](../FULL-QA-PLAN.md) | Earlier QA plan | Historical |
| [`../superpowers/`](../superpowers/) | Design specs and implementation plans | Historical evidence |
| [`../ux-audit/`](../ux-audit/) | UX audit batches | Historical evidence |
| [`../prototypes/`](../prototypes/) | Standalone design mockup | Non-production artifact |

## Status vocabulary

Use these labels consistently in issues, commits, and handoffs:

- **Verified** — exercised by the cited automated or recorded live check, on the
  stated environment. Local, emulator, isolated-staging, and production evidence
  are not interchangeable.
- **Implemented, not yet verified** — present in source, but not
  exercised on the environment that matters.
- **Outstanding gate** — required before real clinic data or production release.
- **Deferred** — intentionally not built; requires a new decision to start.

Never upgrade a status because a later document sounds more confident. A
migration plan, a passing local build, or a design document is not deployment
evidence.

## Maintenance cadence

Update this handbook in the same change that alters behaviour, invariants,
commands, environment variables, or deployment state. At minimum, re-check
[`status.md`](status.md) and [`production.md`](production.md) whenever:

- rules, indexes, roles, or membership semantics change;
- a new collection, service, Worker, or build artifact is added;
- a production gate is closed or a new one is discovered;
- tests or deployment commands change;
- a live deployment is performed.

Keep historical handoffs for evidence. Do not rewrite them to look current; add a
short superseded banner and point to this handbook instead.
