# Development, testing, and worktrees

This guide is harness-neutral. Any editor, agent, or model can follow it.

## Prerequisites

- Node `24.22.2` (the version in `.node-version`); use a version manager or the
  CI setup rather than relying on a system default.
- npm 11 (bundled with Node 24).
- Java 21 for the Firestore/Auth emulators.
- Playwright Chromium for browser suites (`npx playwright install chromium`; on
  Linux CI use `npx playwright install --with-deps chromium`).
- Python is not required.

Do not commit machine-specific paths, credentials, `.env` files, or downloaded
toolchains. If Java or Chromium is installed in a private location, prepend it to
`PATH` or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` in the shell for that run.

## First setup

```sh
npm ci
cp .env.example .env.local   # optional; fill only the values you need
npm run dev
```

`npm run dev` uses the configured Firebase project for real sign-in. The built-in
demo login is always offline and needs no configuration.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js development server |
| `npm run build` | Normal Next build, including type-check |
| `npm run build:staging` | Static export to `out/` |
| `npm run build:production` | Locked production static export to `out-production/`; requires the two production origin variables |
| `npm run build:inventory-lots` | Bundle the Node trusted service to `.next/inventory-lot-service.cjs` |
| `npm run lint` | ESLint; CI gate is `npm run lint -- --max-warnings=1` |
| `npx tsc --noEmit` | Type-check without emitting |
| `npm run test:rules` | Firestore/Auth emulator rules suites (pinned `firebase-tools`) |
| `npm run test:workflows` | React state/effect and mutation-scope suites in jsdom |
| `npm run test:appointments` | Appointment validation, React, and workflow suites |
| `npm run test:consultations` | Consultation/treatment value and activity suites |
| `npm run test:inventory-lots` | Lot service unit + emulator suites (use `INVENTORY_LOT_MEASURE=1` for timing) |
| `npm run test:inventory-expiry` | Expiry notices and dashboard rendering |
| `npm run test:images` | Image Worker, migration, URL, and hardening suites |
| `npm run test:backup` | Referenced-image and full-bucket backup/restore tests |
| `npm run test:offline` | Service-worker cache policy and consent defaults |
| `npm run test:offline:browser` | Real Chromium + emulators + IndexedDB |
| `npm run test:records` | Record validation |
| `npm run test:safeguards` | Record validation, lab-value checks, and unsaved-draft guards |
| `npm run test:safeguards:browser` | Daily-use safeguards in a fresh static export |
| `npm run test:lab-ai` | Lab Printout AI harness (schema, verifier, summary, `ai-relay`, client, UI, golden suite) |
| `npm run test:theme` | Theme and contrast checks against a fresh static export |
| `npm run test:prototype` | Standalone HTML mockup checks |
| `npm run test:appointments:browser` | Appointment flow in a fresh static export |
| `npm run test:billing:browser` | Billing flow in a fresh static export |
| `npm run test:production` | Production build environment regression |
| `npm run test:assistant:*` | Local assistant evaluation and emulator suites |
| `npm run backup:images` | Referenced-image backup (plan by default) |
| `npm run backup:r2-bucket` | Full-bucket R2 backup (plan by default) |
| `npm run verify:r2-bucket` | Offline verification of a bucket backup set |
| `npm run restore:images` | Restore-test upload of a referenced-image backup |

See [`TESTING.md`](../TESTING.md) for each suite's coverage boundaries. The
table here is a quick index, not a replacement.
For the pinned v1 baseline, see [recorded results and reproduction
commands](verification-v1.md) and the [formal acceptance gates](acceptance.md).

## Choosing checks for a change

| Change | Minimum checks |
| --- | --- |
| Docs only | No build required; verify links and commands; do not claim code verification |
| UI copy/layout | `npm run lint -- --max-warnings=1`, affected browser suite, `npm run build` |
| React state or workflow | `npm run test:workflows` plus the affected feature suite |
| Firestore rules, roles, membership | `npm run test:rules`; add positive and negative cases for each role |
| New collection or index | Rules tests, index definition, emulator query, backup/export impact |
| Inventory / lots | `npm run test:inventory-lots`, `npm run test:rules`, affected browser suite |
| Billing / payments | `npm run test:billing:browser`, `npm run test:rules`, billing workflow/reconciliation tests |
| Payroll | `npm run test:rules`, payroll suites, service build, isolated rehearsal |
| Images / Worker | `npm run test:images`, `npm run test:backup`, Worker build |
| Lab AI / `ai-relay` | `npm run test:lab-ai`, `node --test tests/ai-model-discovery.test.mjs`, `npm run test:production` |
| Offline / PWA | `npm run test:offline`, `npm run test:offline:banner`, `npm run test:offline:browser` |
| Production artifact | `npm run build:production`, `npm run test:production`, production browser test |
| Before release | Full sequence in [`TESTING.md`](../TESTING.md) and the cutover checklist |

## Test rules that prevent false confidence

- **Run emulator suites sequentially.** `test:rules`, `test:offline:browser`, and
  other emulator commands share ports 8080/9099. Do not run them concurrently.
- **Build before browser tests that assume a fresh export.** Several suites read
  `out/`; a stale export silently tests old code. Use the npm script where one
  exists.
- **A local pass is not a live pass.** Emulator, jsdom, and static-export results
  do not prove deployed rules, hosted behavior, a physically separate device, or
  production readiness.
- **Use fictional data only.** Never point a test at real clinic records, copy
  private fixtures, or print tokens, patient data, or `.env` contents in output.
- **Do not loosen a control to make a test pass.** Fix the code or the test;
  never disable verification, CORS, audit, or deletion protection for convenience.
- **Record what you ran and what you skipped.** "Tests pass" without the command
  and environment is not evidence.

## Git worktrees

Worktrees let several branches share one repository without switching the main
checkout. They are the preferred isolation for feature, fix, and docs work.

### Create a worktree

From the primary clone, with a clean working tree:

```sh
git fetch origin
git worktree add ../vetcloudpro-<topic> -b <type>/<topic> origin/main
cd ../vetcloudpro-<topic>
npm ci
```

Use a branch type such as `feat/`, `fix/`, `docs/`, `test/`, or `chore/`. If the
team is integrating through a staging branch, branch from that accepted point
instead of `origin/main`, and say which base you used.

### Work in a worktree

- One branch, one worktree, one task. Do not reuse a worktree for an unrelated
  change.
- `node_modules`, `.next`, `out/`, and `.env.local` are per-worktree; run
  `npm ci` after creating it.
- Keep the diff focused. No drive-by formatting, renames, generated artifacts, or
  lockfile churn.
- Commit logical units with a clear prefix. Do not rewrite shared history.
- Push only when the owner has approved publication. A local commit is not a
  deployment.
- Never deploy, publish rules, change live configuration, or run live data
  operations from an ad-hoc worktree. Release artifacts come from a clean,
  accepted commit through the process in [`production.md`](production.md).

### Finish and remove

```sh
git status
git log --oneline origin/main..HEAD   # review the branch
# merge or open a pull request through the agreed process
git worktree remove ../vetcloudpro-<topic>
git worktree prune
```

If the worktree contains uncommitted or untracked files, stop and decide what to
keep. Do not use a forced removal to discard someone else's work.

### Worktree hazards

- A worktree is not a backup. Commit or stash before removing it.
- Do not create a worktree inside another worktree.
- Do not assume a detached HEAD is a branch. Create a named branch before
  committing.
- Do not run two emulator or production-build jobs in parallel on a small
  machine; they contend for ports, CPU, and memory.
- Do not copy a `.env.local` between worktrees without checking which Firebase
  project it targets.

## Coding conventions

- Read the surrounding code first. Match naming, imports, component structure,
  and comment density.
- The project uses Next.js 16. **Read the local guides in
  `node_modules/next/dist/docs/` before changing routing, server/client
  boundaries, or build behavior.** Training data for older Next.js may be wrong.
- Keep Firebase imports lazy in `lib/` so the demo and static shell stay
  lightweight.
- Keep domain validation and authorization in domain modules or rules, not only
  in presentation. Manual forms and any assistant must share the same handlers.
- Use stable IDs and explicit revisions. Never allocate an ID by counting loaded
  rows. Never duplicate a create on retry.
- Preserve the demo isolation and the offline lifecycle. A presentational change
  must not weaken either.
- Add or update tests with the change. A rule change without a negative test is
  incomplete.
- Prefer the project's existing dependencies and scripts. Do not add a library or
  a new build command for something already handled.

## Documentation procedure

- Update the relevant handbook page in the same change as the behavior.
- Put durable facts in `docs/maintenance/`; put one-off session state in a
  handoff and mark it historical.
- Link to runbooks instead of copying procedures that will drift.
- When a document becomes stale, add a short superseded banner naming the
  replacement. Do not silently rewrite historical evidence.
- Keep the root `AGENTS.md` concise. Add detail to the handbook, not to the entry
  point.
