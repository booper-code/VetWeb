# Notes-first visit implementation plan

**Goal:** Make recording a routine visit possible from one screen, with the effects on stock and billing evident before saving.

**Design:** Use the notes-first single screen discussed with the user. A wizard adds steps to notes-only visits; separate beginner and expert modes would make staff learn two workflows. Keep the patient, visit type and time visible, with editing on demand. Show clinical notes first, with one optional entry to the full catalog. Selecting an item adds it immediately at quantity one. Keep quantity, price, and removal visible; show medicine instructions in context and offer other annotations or no-charge settings on demand. Beside Save visit, state the effect on stock and whether the visit has no charge, will post a charge, or needs review. In history, keep pending billing actionable and put corrections in secondary actions.

**Architecture:** React presentation and draft editing only. Reuse existing validation, quote calculation, permissions, save/retry and correction paths. No changes to persistent records, ledger, stock transactions, or rules.

- [ ] Adapt component and browser tests in `tests/clinical-activity.test.mjs` and `tests/patient-dossier.browser.test.mjs` for direct selection, notes-only saves, edits, stock/charge disclosure and pending review. Preserve assertions for invalid quantities, missing times, retries, legacy entries and narrow screens.
- [ ] Update `components/ClinicalActivity.tsx` and `components/ConsultationActions.tsx` for the new flow. Keep failed drafts intact; ensure validation in collapsed sections is discoverable. Use labeled native controls and readable mobile layouts.
- [ ] Align appointment entry points and other existing tests/documentation that describe the replaced controls.
- [ ] Run consultation tests, staging build and affected browser checks. Review the result on the existing localhost preview.
