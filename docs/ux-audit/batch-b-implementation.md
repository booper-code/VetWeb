# Batch B implementation — Find and act

**Scope:** Approved items **4a, 4b, 5a, 7a and 8a** from the [clinic UX plan](../superpowers/plans/2026-11-29-clinic-ux.md). The [approved Batch A review](batch-a-review.md) was the baseline. Astra's independent review is pending.

## Acceptance coverage

| Item | Shipped behavior | Verification |
| --- | --- | --- |
| **4a · Shortcuts** | **Book an appointment** opens the unsaved booking; **All appointments** opens the schedule. **View stock** opens the alert's exact `itemCode`; **Stock alerts** opens and focuses its scan controls without running a scan. **Record visit** opens a named patient picker, then that patient's unlinked visit editor. | Static Chromium: one activation, focus, schedule browse after cancel, exact item, shortcut to scan controls, two same-name patients with distinct guardian/ID/status, cancel back to the selected result. Inventory fixture: vanished code and read-only drawer. Permission and scope checks are also covered by the existing appointment and mutation tests. |
| **4b · Search scope** | The header names the active loaded data set and offers **Clear filter** when filtering. Patients also has **Search clinic patients**. Editing a submitted clinic query clears obsolete choices without running another scan. | Static Chromium: Overview has no filter; loaded inventory filtering and clearing work; moving to Patients carries no invisible filter; same-name active and discharged matches stay distinct. Search workflow tests exercise the five-page budget, Continue, Retry from the last successful cursor, offline zero reads, and stale result cancellation. |
| **5a · Patient directory** | At 390 × 844, the first patient and **Add patient** are in view before intake. One activation opens intake; optional photo and notes are behind a disclosure. Confirmed admission shows the saved name, guardian and ID with **Open record**. | Static Chromium: required breed and out-of-range weight, first invalid focus, draft retention through directory and dossier use, save and direct record open, sign-out reset. Mutation-scope tests cover late acknowledgements across clinic and identity changes. |
| **7a · Catalog** | **Add item or service** opens the existing form on request. Narrow rows expose named details actions, stock with units and status, or **Service** with no sentinel stock; desktop retains price and margin columns. | Static Chromium: first action visible at 320 × 844 and 390 × 844 in the demo, no `999` service quantity, unknown expiry in the summary, focus restoration, and focused create form. Removing the 15-unit example changes the preview from 40 to 25 units; starting and catalog stock remain 25 and the two actual PDF downloads match apart from their generated PDF ID. |
| **8a · Booking and reminders** | New bookings focus Patient; edits focus scheduled date/time. Cancel returns to the originating row if it is still present. The review includes status, duration and notes, and the form states what booking does. The form identifies device time; follow-up retains the Manila cutoff and its separate contact marker. | Static Chromium: keyboard and pointer entry, in-viewport date, review dismissed with no booking, confirmed save, manual reminder copy, edit cancel with original duration and focus, Los Angeles and Manila local dates at the same instant. No compose window or unexpected network request was observed. Patient and inventory PDF contents were unchanged after booking. Follow-up browser test verifies Manila midnight rollover and contact/undo without completing or sending a visit. |

## Rendered evidence

Playwright captured the staging export in Chromium at **390 × 844**, with fictional demo records and external traffic blocked. Before captures came from the Batch A working-tree build. The test harness blocks service workers and external fixture images, so the shell notice and missing avatar are visible in these captures.

| Workflow | Before | After |
| --- | --- | --- |
| Patient module entry | [Intake takes the first viewport](evidence/batch-b/patients-before.png) | [Add patient, clinic search and first directory row](evidence/batch-b/patients-after.png) |
| Inventory module entry | [Alerts and add form ahead of catalog](evidence/batch-b/inventory-before.png) | [Catalog entry with first item, quantity and expiry status](evidence/batch-b/inventory-after.png) |
| Booking | [After the former second activation, the form is lower in the pane](evidence/batch-b/booking-before.png) | [One activation puts the focused patient control and date in view](evidence/batch-b/booking-after.png) |
| Stock alert item | [Drawer after manually selecting the row](evidence/batch-b/stock-target-before.png) | [The same item drawer reached from the alert in one activation](evidence/batch-b/stock-target-after.png) |
| Record visit | — | [Disambiguated patient picker](evidence/batch-b/visit-picker-after.png) · [Selected patient's unsaved visit editor](evidence/batch-b/visit-editor-after.png) |

## Verification results

The targeted browser journeys are in [`tests/clinic-ux-batch-b.browser.test.mjs`](../../tests/clinic-ux-batch-b.browser.test.mjs). Against the Batch A build, the original five focused assertions failed at the expected missing shortcut, filter or directory/catalog behavior. The later stale-choice check also failed before the fix and passed after it.

| Check | Result |
| --- | --- |
| `npm run build:staging` | Passed, including TypeScript and static rendering. |
| Final Batch B acceptance journeys | **11 passed**, including the patient and inventory PDF comparisons across booking. |
| Affected Chromium suites | **61 passed** before the final narrow-catalog spacing adjustment. Includes Batch A, dossier, admission, search, appointments, billing, alerts, theme, offline banner, follow-up, end-of-day, assistant and prototype regressions. |
| Chromium after the spacing adjustment | **38 passed** across B, Batch A, stock alerts, theme, and offline banner; includes the new 320 px visibility check. |
| Focused Node workflows: patient search, appointments, stock alerts, mutation scope and clinic pages | **129 passed**. |
| `npm run test:offline:browser` | **10 passed** with local Firestore/Auth; includes offline read-only intake and visit entry and loaded-search fallback, clinic-scoped inventory edits, audits, and payroll and billing regressions. |
| `npm run test:rules` | Passed all five scripts: membership/authorization, cursor pages, clinical audit, appointment and billing rules. |
| Broad non-emulator Node suite | **439/441 passed**. The two failures are the assistant evaluation cases already reproduced on the Batch A baseline in `tests/assistant-phase2.test.mjs`: “private and denied cases never enter model context; retry does not make partial evidence a success” and “the same cases and scoring apply to all arms; a scripted replay cannot be labelled live.” |
| `git diff --check` | Passed. |

Reproduce the browser checks after building the staging export. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if using a standalone Chromium binary. `BATCH_B_SCREENSHOTS` optionally captures the after evidence into a directory.

```sh
node --test --test-concurrency=1 tests/{clinic-ux-batch-b,clinic-ux-batch-a,patient-dossier,patient-admission,patient-search,appointments,billing,stock-alerts,theme,offline-banner,follow-up,end-of-day,workspace-assistant,ui-prototype}.browser.test.mjs
npm run test:offline:browser
npm run test:rules
```

## Focused self-review and remaining limitations

- The single self-review traced exact IDs and request cancellation, one-time shortcut state, directory and drawer return focus, write confirmation, and permissions. Fixed stale search choices after a query edit, result focus restoration based on the actual clicked control, a mobile menu that could remain open across sign-out, and catalog spacing that placed the first action below the fold at 320 px. The billing rules test adapter was updated to load the existing Batch A balance helper; authorization assertions were retained.
- Patient directory table cells can still require local sideways scrolling on phones. The name and **Add patient** are reachable at 390 × 844, and both identity and status are visible in clinic search. Narrow inventory rows received the approved reflow.
- Draft retention was verified for intake → directory → dossier → intake, plus sign-out clearing. Cross-module draft restoration was not tested. Intake photo upload itself and a live external reminder send were not exercised.
- Rules and offline-browser evidence uses local emulators. Safari/iOS, actual 200% zoom, screen-reader speech and observed first-time staff sessions remain unverified. Chromium screenshots and automated focus assertions do not establish those outcomes.
