<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# VetCloudPro — maintenance entry point

VetCloudPro is a multi-clinic veterinary practice-management web app. It handles
patient records, consultations, appointments, inventory and lots, billing,
payroll, audit, images, exports, and an offline demo. It is a **pilot candidate**,
not a production-ready clinic system. The final product assessment is still
underway, so the release status is **provisional**.

This file is the common entry point for any engineer or coding agent, using any
editor, model, or harness. Read it, then follow the links for detail. Nothing here
requires a particular AI provider.

## Read in this order

| If you need to… | Read |
| --- | --- |
| Understand the system | [`docs/maintenance/architecture.md`](docs/maintenance/architecture.md) |
| Change security, stock, money, audit, images, or offline behaviour | [`docs/maintenance/invariants.md`](docs/maintenance/invariants.md) |
| Set up, test, or use Git worktrees | [`docs/maintenance/development.md`](docs/maintenance/development.md) |
| Deploy, recover, migrate, or touch live data | [`docs/maintenance/production.md`](docs/maintenance/production.md) |
| Know what is verified, blocked, or deferred | [`docs/maintenance/status.md`](docs/maintenance/status.md) |
| Prepare final v1 source acceptance | [`docs/maintenance/acceptance.md`](docs/maintenance/acceptance.md) |
| Understand a settled design choice | [`docs/maintenance/decisions.md`](docs/maintenance/decisions.md) |
| Find the right runbook or historical note | [`docs/maintenance/README.md`](docs/maintenance/README.md) |

Source code, `firestore.rules`, indexes, and recorded live evidence outrank prose.
If a document is stale, fix it in the same change.

## Non-negotiables

- **Rules are the authorization boundary.** Hiding a button is not access
  control. Every new read/write path needs a rule and a negative test.
- **Never weaken the invitation, ownership, audit, or role model to unblock a
  test or an older UI.** Fix forward. Older permissive rules are not a rollback
  target.
- **Roles are transitional.** Source normalizes to `owner`/`member`; stored
  `editor`/`viewer` map to `member`, and the current rules accept all four as
  writable. Do not describe `viewer` as read-only. Rules, Worker, app, and pending
  invitations must move together.
- **No direct client writes to lot-tracked stock, catalog-backed visits, or
  payroll money records.** Use the trusted Cloud Run service with an idempotent
  operation ID.
- **Never allow negative stock. Never hard-delete clinical, billing, or payroll
  history.** Corrections add records; reversals are not refunds.
- **Do not duplicate money, stock, or payroll on retry.** Reuse the original
  operation ID and check history before re-entering.
- **The demo workspace is offline and session-only.** `demo-clinic` must never
  touch Firebase or R2.
- **Staging is not production.** Use the isolated project for rehearsals; the
  legacy shared staging site targets the production backend.
- **No secrets, patient data, `.env` files, or machine-specific paths in Git,
  logs, chat, or tests.**
- **No offline write queue.** Trusted-device caching is read-only.
- **No AI diagnosis, treatment recommendation, or autonomous execution.**
  Production builds lock AI off and exclude appointment and follow-up scheduling
  per the clinic owner's v1 decision.
- **No deployment, rules publication, IAM/allowlist change, role migration, data
  migration, restore, destructive cleanup, or paid upgrade without the owner
  approval in [`production.md`](docs/maintenance/production.md#owner-approval-gates).**

## Status at a glance

- **Verified in source/tests or recorded live checks:** authentication and clinic
  flows, patient records, consultations, appointments, inventory catalogue,
  billing, payroll, audit metadata, image service, offline shell, and fictional
  restore rehearsals. Environment and limits matter; see
  [`status.md`](docs/maintenance/status.md).
- **Outstanding production gates:** final integrated SHA and green CI, treatment
  and payroll sign-offs, Cloud Run connectivity exception, pilot frontend and
  origin, aligned rules/Worker/service, legacy staging isolation, recovery
  sign-off, the saved-clinical-visits Firestore index, real verification email,
  quotas/orphan cleanup, and security review. The source-acceptance record is
  pending; completing it does not authorize production deployment.
- **Deferred:** clinical AI, live assistant execution, offline write queue,
  in-app restore, account deletion, receipt history in the pilot, configurable
  clinic timezone, advanced reporting, MFA, and R2 deletion.

## Development quick start

Requires Node `24.22.2`, Java 21 for emulators, and Playwright Chromium for
browser suites.

```sh
npm ci
npm run dev
npm run lint -- --max-warnings=1
npx tsc --noEmit
npm run test:rules
npm run build
```

- Run emulator suites **sequentially**; they share ports 8080/9099.
- Build a fresh static export before browser tests that read `out/`.
- A local, emulator, or static-export pass is not a live or production pass.
- Read the local Next.js 16 guides in `node_modules/next/dist/docs/` before
  changing routing, server/client boundaries, or build behavior.
- Full command matrix and test selection: [`development.md`](docs/maintenance/development.md).

## Git and worktrees

- One branch, one worktree, one task. Branch from the accepted integration point
  and name it `feat/…`, `fix/…`, `docs/…`, `test/…`, or `chore/…`.
- Run `npm ci` in each worktree; `node_modules`, `.next`, `out/`, and `.env.local`
  are per-worktree.
- Do not deploy, publish rules, or run live data operations from an ad-hoc
  worktree. Release from a clean, accepted commit through the cutover process.
- Do not rewrite shared history or force-push without repository-owner approval.
- Remove a worktree only after committing or stashing; never force away someone
  else's work.
- Details: [`development.md`](docs/maintenance/development.md#git-worktrees).

## Production and approvals

The authoritative sequence is
[`docs/PRODUCTION-CUTOVER.md`](docs/PRODUCTION-CUTOVER.md). The requirements,
current live state, recovery rules, and approval table are in
[`docs/maintenance/production.md`](docs/maintenance/production.md).

At minimum, explicit owner approval is required for: deployment, rules/index
publication, IAM or connectivity changes, Auth/image allowlist changes, role
migration, enabling inventory-lot mode, first real clinic data, payroll policy,
recovery/restore, secret rotation, ownership transfer, account deletion, paid
services, AI activation, R2 deletion, and history rewrite.

## Documentation rules

- Put durable facts in `docs/maintenance/`; put one-off session state in a
  handoff and mark it historical.
- Link to runbooks instead of copying procedures that will drift.
- Keep this file concise. Add detail to the handbook, not here.
- When a document is superseded, add a short banner naming the replacement; do
  not silently rewrite evidence.
- Update [`status.md`](docs/maintenance/status.md) when a gate closes or new work
  is deferred.

## Harness and model neutrality

Any capable coding agent, editor, or model may maintain this project. Do not add
workflows, prompts, file formats, or commands that require a specific vendor,
model, or harness. Harness-specific preferences belong in untracked local
configuration, not in project documentation.

The former project note “when delegating to Hy4 Flash, use its high thinking
variant” is retained only as an optional local preference: if that model is
chosen, prefer its stronger reasoning variant. It is not a project requirement,
and no documentation or workflow may depend on it.
