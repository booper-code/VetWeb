# Batch C implementation — Clinic operations

Implemented **6b, 9a, and 10a** from the [clinic UX plan](../superpowers/plans/2026-11-29-clinic-ux.md). The session started in the clean, detached `silent-panda` worktree at `a582420`. The plan and reviewed A/B changes were in the linked `patient-dossier-workflow` worktree. Approved A/B changes and their documented baseline were checkpointed there as `8a7cd7a`. Batch C remains in that worktree for review, and the broader audit research and reference captures remain untracked.

## Changes and acceptance

| Item | Result |
| --- | --- |
| **6b · End-of-day report** | Overview opens a read-only report. At 390 × 844, the Manila business date and the start of collections are visible before any clerk controls. Section read times remain visible. The fictional clerk is a closed disclosure below the report and is available only in the AI-enabled demo. Refresh still reads only; collections exclude unitemized settlements, reversals are differentiated from refunds, and debt is explicitly current. |
| **9a · Inventory CSV** | Choosing a file displays its name, rows ready to import, duplicate and skipped lines, and any blocking validation. Duplicates are checked against the file and loaded catalog. Codes generated for blank SKUs are fixed for that preview. Cancel and file selection write nothing. A single explicit confirmation uses the existing audited per-item create path and receipt gate. A stop identifies confirmed saves, a rejected or unconfirmed row where applicable, and unattempted lines. Unconfirmed rows are never retried automatically. |
| **10a · Staff and payroll** | The phone roster keeps names and edit actions together, and the period rows put the staff member and review action in view without sideways scrolling. One keyboard-operable dialog reviews limits and both calculated and manual payouts. It shows staff, period, approved or proposed amount, already paid, requested payout where applicable, and remaining amounts. Approving a limit does not post money. Cancel writes nothing, and stale or rejected reviews direct staff to refresh before trying again. Cash in/out, ledger integrity and period closing still use their existing paths. |

## Rendered evidence

| Workflow | Before | After |
| --- | --- | --- |
| Report with demo AI enabled | [Clerk before the report](evidence/batch-c/daily-report-before.png) | [Manila date, collections and freshness first](evidence/batch-c/daily-report-after.png) |
| Inventory CSV | [Selecting acted as import](evidence/batch-c/csv-before.png) | [Review with explicit import and cancel](evidence/batch-c/csv-after.png) |
| Staff and payroll | [Phone roster clipped the edit action](evidence/batch-c/roster-before.png) | [Phone roster](evidence/batch-c/roster-after.png) · [Payout review](evidence/batch-c/payroll-review-after.png) |

Captures use 390 × 844 Chromium with fictional records. The report, import and roster use the staging export. The payout review uses the application with local Firestore/Auth and the staging stylesheet. The staging browser harness blocks external requests and service workers.

## Verification

- Against the A/B checkpoint, the rendered checks reproduced the report controls below the fold, writes on CSV selection, and the roster edit action outside the viewport. The follow-up CSV test also failed before the preview identified the first rejected row and the importable prefix.
- The focused Node tests for report values and loading, payroll values, record validation and patient PDF logic passed **16/16**. The build passed TypeScript and static rendering.
- The final focused Chromium run passed **10/10**, covering the new mobile journeys, read-only report and clerk, CSV validation, and billing and receipt output. The broader Chromium run passed **78/79**; the Batch B booking review timed out at local page load and passed on its isolated rerun.
- `npm run test:offline:browser` passed **10/10** against local Firestore/Auth. CSV cancel left inventory, audit and receipt collections empty. The interruption test deliberately lost an acknowledgement after a row committed and verified the reported confirmed, unconfirmed and unattempted rows against the database. The suite also checked offline preview invalidation, permission denial, clinic isolation, simultaneous Owner/Member payout attempts, stale review, reconciliation of older payouts and the close-period guard. An earlier payroll run timed out waiting for a transient toast; the final test asserts review completion and saved ledger state.
- The broad non-emulator Node run passed **440/442**. The two red cases are the same pre-existing `tests/assistant-phase2.test.mjs` failures reported for Batch B: “private and denied cases never enter model context; retry does not make partial evidence a success” and “the same cases and scoring apply to all arms; a scripted replay cannot be labelled live.”
- `npm run test:rules` passed all five scripts on Java 21: the standalone Firestore scenarios and all **77** reported tests across clinic paging, clinical audit, appointments and billing. An earlier run overlapped other checks and timed out waiting for the emulator.
- Focused lint passed. Repo-wide lint still reports `react-hooks/set-state-in-effect` at `app/page.tsx:174`, also reproduced on the A/B checkpoint.
- The actual downloaded patient PDF retained **PHP 0.00** current ledger debt and **PHP 6,000.00** unverified legacy amount. Chromium print rendering retained Dobby’s **PHP 1,500.00** as unverified. The billing journey checked the downloaded **PHP 500.00** payment receipt and its reversed copy.

## Focused self-review and outstanding risks

The self-review followed the UI into its existing scope and write guards: report Refresh only reloads data; CSV confirmation stops after the first error and does not replay an uncertain row; payroll confirmation uses the reviewed ID, period and amount and still goes through the existing transactions. The receipt flag, rules, ledger calculations and schema were preserved. Review exposed a missing advance warning for a row rejected by the inventory validator; the preview now calls it out and labels the safe prefix with the number of items that can be saved.

- CSV import is sequential. If a response is lost, the reported count excludes the unconfirmed row even if it committed. Users need to check the displayed item code before importing that row again, especially if the input SKU was blank. Leaving Clinic setup stops the remaining loop and does not undo an in-flight write. The outcome stays available when reopening Clinic setup in the same workspace session; it is not retained across reloads or workspace changes.
- Payroll reviews use the latest confirmed limit the browser has received. A concurrent change can still reach the server first; the period and remainder are checked there, and a rejected review is not retried.
- Safari/iOS, real screen-reader speech, physical print, 200% zoom and observed first-time staff use were not verified.

## Confirmed review corrections

1. **Payroll:** The append transaction verifies the reviewed approved and already-paid minor-unit amounts before staging any ledger writes. Even if a stale amount would still fit under the limit, it needs a new review. Limit approval also checks that the available older payouts still match what was reviewed. Existing role checks, period closure, payout caps and ledger-chain writes remain in place.
2. **CSV navigation:** An in-flight row keeps the import locked after a navigation round trip. The current workspace retains the final outcome, including unattempted rows; it does not resume the loop after the view is left.
3. **CSV conflicts:** A SKU in use or reserved by a deleted record is reported as a definite rejection. A lost acknowledgement remains unconfirmed; neither the app nor the SDK replays the row. The existing receipt gate and audit transaction are retained.
4. **Assistant navigation:** The current and former report names both direct the user to **Overview → End-of-day report**.

**Verification:** Before the fixes, the targeted tests reproduced a still-affordable stale payout being committed, a second import becoming available while an earlier row was in flight, a reserved SKU reported as unconfirmed, and a navigation question falling through with the new report name. The staging build and the targeted static Chromium/assistant run passed (**16/16**). The selected Firestore rules scenarios and the focused emulator browser run passed (**4/4**, including both CSV subtests). The latter verified the actual database, audit and receipt outcomes and retained the Owner/Member concurrency and close-period checks. Focused lint and `git diff --check` passed.

**Focused self-review:** Traced both payout entry points through the same reviewed values and transaction checks, including retries after contention. Confirmed that an obsolete workspace cannot publish its import result to a different identity or clinic. With one SDK attempt per CSV row, contention can stop an import and require explicit review; the existing stock write, receipt and audit remain atomic per row. Reviewed both assistant search terms through the normal routing entry point.
