# v1 development-freeze verification

The [acceptance record](acceptance.md) owns the decision and required sign-offs.

## Re-pinned v1 candidate evidence (2026-12-20)

Recorded 2026-12-20 on Windows using local fixtures, Firestore/Auth emulators,
and Chromium, and verified on GitHub Actions `ubuntu-latest` (Node 24.22.2,
Java 21). Application commit `70ad3b12426577116592d3cd559bf5047bd6e7a7`,
tree `5ffc90e4fb3bd16f82e8d79621ab1e8fa6c979e5` (building on the Dec 3
`cdc727a` baseline with Hybrid Clinic Daybook UI, approved UX Audit Batches A–C,
the expanded `.github/workflows/verify.yml` from `2f9869c`, and the
`tests/end-of-day-workflow.test.mjs` summary-row alignment in `70ad3b1`).

| Checks | Recorded result |
| --- | --- |
| Remote CI: `Verify application` (`ci/v1-candidate-70ad3b1`) | **Passed** in 7m13s on `ubuntu-latest` (Node 24.22.2, Java 21), matching `headSha` `70ad3b12426577116592d3cd559bf5047bd6e7a7` — [run 50570990204](https://github.com/booper-code/VetWeb/actions/runs/50570990204). |
| `node --test tests/billing-reconciliation.test.mjs tests/billing-workflow.test.mjs tests/end-of-day-workflow.test.mjs` | 23/23 passed locally after aligning the duplicate-row assertion with Daybook's `Total recorded collections` summary row. (Prior CI run [50570175740](https://github.com/booper-code/VetWeb/actions/runs/50570175740) on `2f9869c` failed solely on that assertion.) |
| `npx --no-install tsc --noEmit` | Passed cleanly. |
| `npm run lint -- --max-warnings=1` | Passed cleanly. |
| Added unit/value/PDF suites: `npm run test:safeguards`, `npm run test:consultations`, `npm run test:inventory-expiry`, and `node --test` on `password-reset-demo`, `backup-values`, `billing-values`, `end-of-day-values`, `patient-search-workflow`, `patient-dossier-overview`, `clinic-query`, and `patient-pdf` | All passed. |
| Build artifacts: `npm run build:staging`, `npm run build:production`, `npm run build:inventory-lots` | All passed; `build:production` completed cleanly with no `theme.css` resolution error. |
| Added Playwright browser suites: `npm run test:safeguards:browser`, `npm run test:billing:browser`, `offline-banner`, `patient-search`, `daybook`, `clinic-ux-batch-b`, and `production-static` | All 35 added browser tests passed. |
| Sequential Firestore/Auth emulator suites: `npm run test:rules`, `npm run test:inventory-lots`, `npm run test:assistant:phase3:firestore`, `npm run test:offline:browser` | All 4 passed sequentially. |
| Exact end-to-end Chromium/emulator delayed-membership-response race (standalone scratch harness) | **Passed locally** (1/1, 10.6s, zero page errors) on unmodified `70ad3b12426577116592d3cd559bf5047bd6e7a7` using `firebase-tools@15.36.0` Auth/Firestore emulators (`demo-vetcloud-rules`) and Chromium. Confirmed a delayed server-confirmed positive response (`exists: true`, `fromCache: false`, `role: 'member'`) could not override newer cross-tab revocation, the revocation marker was retained, trusted offline retry remained closed, and fresh online confirmation after reinstatement cleared the marker and restored entry. |

**Outstanding / pending:** Exact-SHA remote CI on Linux and the exact end-to-end
Chromium/emulator delayed-membership-response race check are **Passed** for
`70ad3b12426577116592d3cd559bf5047bd6e7a7`. Formal source acceptance (treatment
sign-off, payroll sign-off, written clinic accounting-policy approval) and
production authorization remain **Pending** (**CONDITIONAL GO for development
freeze**).

## Session 46 candidate evidence

Recorded 2026-12-03 on Windows using local fixtures, Firestore/Auth emulators,
and Chromium. Application commit `cdc727ad686074e371fa6ae011bd8d91e3e61148`,
tree `c6154dc88f552b390f5e608f5bb464d7ca45aadd`. These results summarize the
existing Session 46 checks.

| Checks | Recorded result |
| --- | --- |
| `npm run lint -- --max-warnings=1` | Passed. |
| `npm run test:offline`; `npm run test:workflows` | 13/13 and 104/104 passed. Workflows include the controlled delayed-membership race regression in `tests/mutation-scope.test.mjs`. |
| `npm run test:images`; `npm run test:backup`; `npm run test:production`; `npm run test:records` | Passed: 22, 23, 2 and 6 tests respectively; two backup tests skipped. |
| `node --test` on `login-recovery`, `payroll-values`, `assistant-investigation`, `billing-reconciliation`, `billing-workflow`, and `end-of-day-workflow` | 44/44 passed. |
| `npm run test:assistant:phase2b`; `npm run test:assistant:phase3`; `npm run test:appointments`; `npm run test:prototype` | 23/23, 8/8, 25/25 and 1/1 passed respectively. |
| `npm run test:rules`; `npm run test:assistant:phase3:firestore`; `npm run test:inventory-lots`; `npm run test:offline:browser` | All exited 0 on the serial emulator run. Offline Chromium passed 17/17; inventory lots passed 4 unit and 12 service tests, with one optional benchmark skipped. |
| `npm run test:safeguards`; `npm run test:consultations`; `node --test` on `password-reset-demo`, `backup-values`, `billing-values`, `end-of-day-values`, `patient-search-workflow`, `patient-dossier-overview`, `dashboard-expiry-render`, and `clinic-query` | All exited 0. |
| `npm run build`; `npm run build:staging`; `npm run build:production`; `npm run build:inventory-lots` | All exited 0. Next.js completed its TypeScript phase in the normal, staging and production builds. |
| `npm run test:appointments:browser`; `npm run test:theme`; `npm run test:safeguards:browser`; `npm run test:billing:browser` | 1/1, 13/13, 8/8 and 1/1 passed respectively. |
| `node --test tests/offline-banner.browser.test.mjs tests/patient-search.browser.test.mjs`; `node --test tests/production-static.browser.test.mjs` | 9/9 and 1/1 passed respectively. |
| Independent cross-tab storage ordering checks | Passed. The checks confirmed that newer revocation state wins over older membership state. |

The first emulator batch and standalone `npx --no-install tsc --noEmit`
invocation logged npm `EUSAGE`. The serial emulator rerun passed, and the three
Next.js builds completed their TypeScript phases. No successful standalone
`tsc` invocation is recorded here. The production export logged a `theme.css`
resolution error before completing successfully and passing its browser check.

**Outstanding:** The exact end-to-end Chromium/emulator
delayed-membership-response race was not executed. The controlled regression,
storage ordering checks, and passing offline browser suite provide partial
evidence for that scenario. No new implementation defect was identified by the
checks that ran. Exact-SHA remote CI, formal source acceptance, and production
authorization remain pending. The status remains **CONDITIONAL GO for
development freeze**.

## Session 39 integration baseline

Session 39, 2026-12-03: local evidence for application commit
`493656f8e32ffa60aed86da0f3b145054ef516f9` on `staging-acceptance`
(tree `b66991956483b6adc3db32840ea63a52540aa5a2`).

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

Check out the full application SHA for the session being reproduced and confirm
`git rev-parse HEAD` matches. The following commands are the Session 39 baseline;
see the Session 46 table for the checks recorded on `cdc727a`, and
[`.github/workflows/verify.yml`](../../.github/workflows/verify.yml) for the
expanded command list on `70ad3b12426577116592d3cd559bf5047bd6e7a7`.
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
