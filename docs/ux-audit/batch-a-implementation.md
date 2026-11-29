# VetCloudPro — Batch A implementation report

**Scope:** 1a, 1b, 2a, 2b, 3a and 6a, plus the stock-alert locator correction explicitly assigned to Batch A. See [Astra’s plan](../superpowers/plans/2026-11-29-clinic-ux.md), the [rendered audit](README.md), and its [evidence coverage notes](evidence/coverage-notes.md). Work is in the `patient-dossier-workflow` worktree, based on `a582420` with the existing demo inventory batch preview and PDF/print edits included as baseline.

## What changed

| Plan item | Implementation and review points |
| --- | --- |
| **1a — Navigation and modal focus** | The closed mobile sidebar is removed from keyboard navigation; the toggle exposes its expanded state. An open mobile menu keeps the covered workspace inert, with a Close button and Escape. Inventory uses a native modal while retaining its side-drawer layout. Offline status appears inside the drawer. Tab stays out of background controls, Escape handles the current decision first, and closing returns focus to the initiating item or the catalog heading if that row disappeared. |
| **1b — Reading position** | A module change resets the main scroll pane and focuses its heading or start. Existing assistant appointment handoffs and appointment-linked visit editors focus their form. Assistant dialog dismissal leaves focus at the new destination. Inventory details close without resetting catalog filters or the list scroll position. |
| **2a — Form names and validation** | Inventory creation and editing have distinct associations for name, classification, buying price, selling price, stock and threshold, with currency/units. Admission, inventory edits and profile saves associate field errors and focus the first invalid control while preserving values. The pass also named profile lab inputs and the payroll period selector, and made the labeled CSV input keyboard reachable. |
| **2b — Confirmations and feedback** | Patient and inventory deletion isolate the named record, consequence, cancel and confirm actions. Cancel preserves the draft. Inventory asks before dropping dirty changes, including if the item disappeared. A changed inventory revision invalidates deletion from the old editor; the existing audited mutation receives the reviewed revision. Failures remain in the owning surface. Workspace status feedback sits outside the scrolling pane and cannot intercept taps. |
| **3a — Workspace loading** | Membership and invitation results are handled independently. A failed membership read offers Retry with the same signed-in identity and does not show empty-state or create-clinic prompts. A confirmed empty result still offers clinic creation. Existing memberships remain available if an invitation is invalid. |
| **6a — Balance certainty** | Overview, the dossier Profile and Billing, and the patient-list PDF with appended charts use End-of-Day’s verified, unverified and unknown categories and exact minor-unit formatting. Legacy zero remains labeled but does not take an Overview alert slot from a positive balance. The PDF identifies totals for included patient rows, flags loaded-only patient and consultation coverage separately, and retains chart matching by ID. |

The implementation reuses the existing Firestore permissions and rules, clinic and identity checks, edit/read-only gates, validation, payment and stock operations, transaction logic and audit mechanisms. It adds no persistent data or production dependencies. Appointments remains off the sidebar; batch receiving and removal remain demo-only.

## Before and after

All captures use the fictional demo, synthetic test data, or the chooser’s local fixture. Drawer captures use the 320, 390 and 1440 CSS-pixel widths at 844 px high.

| Surface | Before | After |
| --- | --- | --- |
| Inventory drawer, 320 px | [PNG](evidence/batch-a/before/drawer-320.png) | [PNG](evidence/batch-a/after/drawer-320.png) |
| Inventory drawer, 390 px | [PNG](evidence/batch-a/before/drawer-390.png) | [PNG](evidence/batch-a/after/drawer-390.png) |
| Inventory drawer, 1440 px | [PNG](evidence/batch-a/before/drawer-1440.png) | [PNG](evidence/batch-a/after/drawer-1440.png) |
| Catalog fields, 390 px | [PNG](evidence/batch-a/before/catalog-fields.png) | [PNG](evidence/batch-a/after/catalog-fields.png) |
| Inventory delete decision, 390 px | [PNG](evidence/batch-a/before/catalog-delete.png) | [PNG](evidence/batch-a/after/catalog-delete.png) |
| Patient delete decision, 390 px | [PNG](evidence/batch-a/before/patient-delete.png) | [PNG](evidence/batch-a/after/patient-delete.png) |
| Failed workspace read, 390 px | [PNG](evidence/batch-a/before/workspace-error.png) | [PNG](evidence/batch-a/after/workspace-error.png) |
| Overview balance alert, 390 px | [PNG](evidence/batch-a/before/overview-balances.png) | [PNG](evidence/batch-a/after/overview-balances.png) |
| Downloaded patient-list PDF, page 1 | [PNG](evidence/batch-a/before/patient-list-pdf.png) | [PNG](evidence/batch-a/after/patient-list-pdf.png) |

The chooser baseline is the audit’s local failed-read fixture, and the PDF baseline is the audit’s Chromium download. Screenshot pixels show layout and wording; the browser assertions also check tab order, focus, input names, and state transitions.

## Verification

| Check | Result |
| --- | --- |
| `npm run lint` and `npm run build:staging` | Both passed, including TypeScript compilation and static export. |
| Chromium regression on the final staged build | **59/59**. Includes keyboard and drawer behavior at 320, 390 and 1440 CSS px; draft retention, failed/stale confirmation, admission and profile errors, chooser states and Retry, focused assistant handoffs, receipt and PDF, and light/dark theme checks. |
| `npm run test:rules` | Passed on a sequential Java 21 run: standalone Firestore scenarios and all 77 TAP checks across cursor reads, clinical audit, appointments and billing. |
| `npm run test:offline:browser` | **10/10** on the sequential rerun. Covered current clinic/identity scope, membership and invitations, stale reads, audited inventory changes, import, payment recovery, payroll concurrency and device cleanup. |
| Non-emulator Node suite (`tests/*.test.mjs`, excluding browser, rules and Firestore-emulator files) | **436/438**. Both failures reproduced in an archive of `a582420`; details below. Final focused checks passed **18/18** for record validation and balance values, and **21/21** for scope and completion behavior of patient edits and patient/inventory deletion. |
| Actual generated files | Chromium’s demo download contains current ledger debt of **PHP 0.00**, an unverified legacy total of **PHP 6,000.00** and the same classifications in the appended charts. Chromium’s dossier print engine rendered Dobby’s **PHP 1,500.00** as unverified. The billing browser test checked the generated receipt and payment amount. Separate exporter checks passed for linked visits after a name change, long notes, long inventory reorder lists, stock-only valuation, and mixed verified/unverified/unknown values with independent patient/consultation coverage flags. |

Baseline browser runs reproduced focus escaping the old inventory drawer at all three widths, edit actions exposed during delete, false workspace emptiness, misleading balance copy, and the three-match expiry locator. The final stock-alert test scopes the same expiry assertion to the item summary and retains the downstream reorder, service and clearing checks. Focused browser cases also reproduce and check the reviewer’s menu, stale inventory, draft preservation, balance ordering and field-focus findings.

To repeat the Batch A rendered checks from the worktree, build with `npm run build:staging`, then run:

```sh
node --test --test-concurrency=1 \
  tests/{clinic-ux-batch-a,patient-dossier,appointments,billing,stock-alerts,theme,offline-banner,patient-admission,end-of-day,follow-up,ai-clerk-demo,ai-clerk-qa,ai-provider-settings,patient-search,workspace-assistant,ui-prototype}.browser.test.mjs
```

For a new capture set, point `CLINIC_UX_SCREENSHOTS` and `CLINIC_UX_PDFS` to temporary directories. See [local test setup](../TESTING.md) for Chromium and Java; the rules and browser emulator runs were executed sequentially.

## Open issues and independent review

- Two pre-existing failures in `tests/assistant-phase2.test.mjs` remain: “private and denied cases never enter model context; retry does not make partial evidence a success” (`security-02-en`), and “the same cases and scoring apply to all arms; a scripted replay cannot be labelled live” (expected zero failures, got two). Both fail at the baseline commit; they were left outside Batch A.
- The first emulator attempt while the staging build was active hit the documented startup timeout. An earlier browser-emulator run also timed out waiting for a concurrent payroll result; the sequential rerun completed **10/10**. No payroll logic was changed.
- Chromium print output was inspected as a PDF. The interactive print dialog, physical printing, Safari/iOS, real screen-reader speech, 200% zoom, and the staff observation gate still need Astra or staff validation. No production or shared service was used for the run.
- Inventory confirmation now fails closed on a changed or missing item; it does not infer a replacement by name. The PDF explicitly scopes its balance and history sections without expanding the dataset or changing what users can export. These are the two review decisions most worth rechecking on a multi-user clinic.

Batch A remains in the worktree for Astra’s independent review. Subsequent batches were not started.
