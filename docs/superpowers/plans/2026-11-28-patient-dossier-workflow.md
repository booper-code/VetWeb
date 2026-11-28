# Patient dossier workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Save clinical activity without being blocked by an unfinished balance review, while preventing duplicate stock deductions and charges.

**Architecture:** Keep the existing audited consultation and append-only billing ledger. Commit a ready charge with the consultation, and store a pending charge snapshot on the visit when it needs human review. Clinical corrections advance the consultation revision and preserve the prior text in an immutable correction record.

**Tech stack:** Next.js static export, React, TypeScript, Firestore Web SDK and Firestore rules.

**Spec:** [Patient dossier handoff](../../PATIENT-DOSSIER-HANDOFF.md), with the billing and correction choices below.

## Global constraints

- Notes-only visits and all catalog categories remain available. Present recommended categories first; never select or bill an item merely because of the visit type.
- Priced lines are billed by default, with a per-line no-charge choice and a visit-level **Review billing later** option. Show the amount before save. Fall back to **Billing pending** when the opening balance is unresolved, the visit falls within a reviewed opening period, or the visit updates two stock items and uses all three audited clinical writes.
- Review pending charges individually. Confirm posting at the saved price, or close the pending charge with a reason if it was already included or is waived. Pending review never dispenses stock.
- Owners and Members can correct visit type and clinical notes, including a reason or a clarification of misrecorded items. Show **Modified** and retain the prior text. Stock quantities, the actual visit time, linked appointments, signed staff identity, and posted financial amounts remain fixed; financial and stock corrections use the existing audited workflows.
- Leave historical visits unbilled. Demo mode stays local. Use the emulator and fictional data; no deployment.

## Review focus

- Price and stock changes between form review and commit; no partial save or surprise charge.
- Two stock items and the full treatment line limit in one audited transaction.
- Duplicate or concurrent save/review attempts and lost responses; one dispense and one receipt.
- A pending charge at the opening cutoff; no implied posting during opening verification.
- A correction by a different editor after payment; no change to the paid ledger or original clinician.

### Task 1: Save and review visit charges

- [x] Add billing value tests for a Grooming and medicine snapshot (with one line waived), pending nonzero legacy balance and cutoff on the boundary, and an explicit review that posts without stock.
- [x] Add a dossier browser test for a pending Grooming charge, deliberate post at review, and continued access to a notes-only visit. Add emulator coverage for a full mixed visit, rollback, duplicate operation, and competing pending reviews.
- [x] Observe the relevant tests fail for missing behavior.
- [x] Add the pure snapshot and eligibility functions, `saveConsultation` and the billing branches of `changeConsultation`, matching rules, and the equivalent demo path. Extend the activity form and the existing billing history to show the quote and charge source.
- [x] Run `npm run test:consultations`, billing value/workflow tests, and the relevant emulator and browser suites.

### Task 2: Make audited clinical corrections

- [x] Add a browser test for a type/notes correction with a required reason, and emulator coverage for a different editor, stale revisions and immutable original values.
- [x] Observe the tests fail for missing behavior.
- [x] Add the correction branch of `changeConsultation`, the immutable correction rules/backup entry, and the dossier correction form and **Modified** badge.
- [x] Run `npm run test:rules`, `npm run build:staging`, dossier/billing/appointments browser suites and `npm run test:offline:browser`.

The broad offline browser run timed out at the CSV import assistant assertion. The focused browser and rules results are recorded in the handoff.
