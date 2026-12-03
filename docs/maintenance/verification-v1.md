# v1 development-freeze verification

Session 39, 2026-12-03: local evidence for application commit
`493656f8e32ffa60aed86da0f3b145054ef516f9` on `staging-acceptance`
(tree `b66991956483b6adc3db32840ea63a52540aa5a2`). The [acceptance
record](acceptance.md) owns the decision and required sign-offs.

## Recorded results

| Environment and checks | Session 39 result |
| --- | --- |
| Windows, Node 24.22.2: TypeScript and ESLint | Passed `npx --no-install tsc --noEmit` and `npm run lint -- --max-warnings=1`. |
| Local unit and React suites | Workflows **102/102**. Offline policy/revocation, safeguards, records, image, backup, production build environment, assistant fixtures, consultations, appointments and targeted billing, payroll, demo-reset, Manila date, patient-search and validation regressions passed. |
| Firestore/Auth emulators, Java 25 | Rules, assistant Firestore and inventory-lot suites passed. `tests/billing.rules.test.mjs` checks direct treatment writes under absent, false and true `inventoryLotsEnabled` and allows notes-only visits. `tests/inventory-lot-service.test.mjs` exercises trusted treatment and stock transactions in lot mode. |
| Chromium and Auth/Firestore emulators | Offline browser **17/17** on the final serial run. Fictional Owner removal and Member reinvitation, stale index rejection on connected reload, scope and device cleanup, billing recovery and payroll limits. |
| Local static export and Chromium | Theme **13/13** and combined offline-banner/patient-search **9/9** on the final serial run. Daily-use safeguards, appointments and billing browser checks passed; production static browser checks confirmed AI and scheduling exclusions. |
| Build artifacts | Normal and staging builds, production-locked export and trusted-service bundle passed. The static builds used `.example.invalid` origins; no hosted endpoint was exercised. |

Earlier browser attempts hit a fixture race (the sidebar was queried before the
new membership check finished) and reconnect/workspace-entry timeouts. The
fixture now waits for workspace entry and the affected suites passed serially.
The observed variation is a limitation of this run. The documented CI toolchain
uses Linux and Java 21; remote execution for this SHA remains pending.

The [fictional desktop/mobile captures](evidence/session-26-visual-evidence-6a165cf/index.md)
are preserved as earlier visual evidence for `6a165cf`. They show layout in the
local demo, not final-candidate behavior or deployed acceptance. The results
above summarize Session 39's command output; raw logs can contain local paths
and emulator action links and are not required to reproduce the checks.

## Reproduce from a clean checkout

Check out the full application SHA above and confirm `git rev-parse HEAD` matches.
Use [development prerequisites](development.md#prerequisites), `npm ci`, and
`npx playwright install chromium` (or the documented Linux CI variant). Use no
live Firebase config, credentials, or real clinic data. Run commands in order;
the emulator commands share ports, and browser/build jobs can contend on the
same machine. Stop on a failure and preserve the command, environment and result.

```sh
npx --no-install tsc --noEmit
npm run lint -- --max-warnings=1
npm run test:workflows
npm run test:rules
npm run test:assistant:phase3:firestore
npm run test:inventory-lots
npm run test:offline
npm run test:offline:browser
npm run test:images
npm run test:backup
npm run test:production
npm run test:records
npm run test:safeguards
npm run test:appointments
npm run test:consultations
npm run test:assistant:phase2b
npm run test:assistant:phase3
npm run test:prototype
node --test tests/login-recovery.test.mjs tests/password-reset-demo.test.mjs tests/payroll-values.test.mjs tests/backup-values.test.mjs tests/assistant-investigation.test.mjs
node --test tests/billing-reconciliation.test.mjs tests/billing-workflow.test.mjs tests/end-of-day-workflow.test.mjs tests/billing-values.test.mjs tests/end-of-day-values.test.mjs tests/patient-search-workflow.test.mjs tests/patient-dossier-overview.test.mjs tests/dashboard-expiry-render.test.mjs tests/unsaved-drafts.test.mjs tests/lab-values.test.mjs tests/clinic-query.test.mjs
```

For the artifact checks, use these shell environment values (`export` in a POSIX
shell; `$env:NAME = 'value'` in PowerShell):

| Variable | Local verification value |
| --- | --- |
| `NEXT_PUBLIC_IMAGE_WORKER_URL` | `https://staging-images.example.invalid` |
| `VETCLOUD_PRODUCTION_NODE_ORIGIN` | `https://trusted-service.example.invalid` |
| `VETCLOUD_PRODUCTION_IMAGE_ORIGIN` | `https://images.example.invalid` |

```sh
npm run build
npm run build:staging
npm run test:theme
npm run test:safeguards:browser
npm run test:appointments:browser
npm run test:billing:browser
node --test tests/offline-banner.browser.test.mjs tests/patient-search.browser.test.mjs
npm run build:production
node --test tests/production-static.browser.test.mjs
npm run build:inventory-lots
```

Use the fresh `out/` and `out-production/` from those commands. Expected:
exit 0 for each command, with no test failures; keep browser suites serial.
See [suite coverage](../TESTING.md) and the separate
[remote workflow](../../.github/workflows/verify.yml). These procedures preserve
reproducibility; a documentation-only edit does not require rerunning them.
