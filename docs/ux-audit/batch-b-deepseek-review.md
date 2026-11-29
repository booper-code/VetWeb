# Batch B — independent adversarial review (DeepSeek)

**Reviewer:** DeepSeek V4.1 Flash (independent of Astra's review; Astra's findings were not read)
**Date:** 2026-11-29
**Scope reviewed:** Batch B items **4a, 4b, 5a, 7a, 8a**, the working-tree diff that implements them, the Batch B browser journeys, and the rendered evidence.
**Inputs read:** `docs/ux-audit/batch-b-implementation.md`, `docs/superpowers/plans/2026-11-29-clinic-ux.md`, the implementation diff, the tests, and the screenshots.
**Production code changes:** none. Scratch probes were written to `/tmp/opencode/probe-batch-b*.mjs`.

---

## Verdict

**CONDITIONAL APPROVAL — do not merge as shipped.**

The implementation is technically sound on the dimensions that carry the most risk: record identity is carried by ID (not name), persisted-clinic visit selection uses a server read, all five items meet their scripted acceptance assertions, and I found **no wrong-record, permission, ledger, stock, or audit-integrity defect**.

However, the batch is not ready for first-time clinic staff until the interaction corrections **R1–R6** below are made. R1 is a P1 break in the “record a visit” flow. The remaining items are P2 interaction/state defects that the current tests do not catch. Several are small, local fixes; none require schema, rules, or write-semantics changes.

The verification table in `batch-b-implementation.md` is accurate as far as it goes, but it overstates coverage of “one-time shortcut state”, “drawer return focus”, and “cancel back to the selected result”: those assertions pass while the resulting screen is still a misleading dead end.

---

## What I actually ran

Current staging export (`out/`, newer than every `app/`, `components/`, `lib/` source) with Playwright Chromium 159:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
  node --test --test-concurrency=1 tests/clinic-ux-batch-b.browser.test.mjs
```

Result: **11/11 passed** (16.2 s). This confirms the shipped build is the one described in the implementation doc and that the documented Batch B journeys pass. It does **not** establish correctness of the unasserted states below.

Independent probes used the same static demo harness and additionally exercised: a dossier opened from the directory, the visit-editor cancel path, the “other directory tab” empty state, the header filter over the admission/add-item forms, booking-save focus, and the inventory discard path. Probe outputs are quoted in the findings.

---

## Confirmed defects (reproduced)

### S1 · P1 · 4a · Cancelling the visit editor leaves the patient picker in a misleading, half-finished state

**Where:** `components/PatientRecordsView.tsx` — `onFinishVisitPicker` is called as soon as a patient is chosen (lines 534–542), and the visit recorder's cancel path then calls `closeDossier()` (line 997). `components/ClinicPatientSearch.tsx` renders “Choose patient” only while `choosingForVisit` is true (lines 16, 103–104).

**Observed (fresh demo, 390×844):**

```text
B1. picker heading still present after cancelling visit editor   0
B2. choose-patient buttons after cancel                          0
B3. open-patient buttons after cancel                            1
B4. focus after cancelling visit editor  { tag: BUTTON, label: "Open patient Dobby (PAT-00101)" }
B5. visit notes textarea present after reopening via Open patient 0
```

**Why this matters:** The primary daily flow is “record a visit for one of two same-name patients”. If staff pick the wrong Dobby (or decide to switch), Cancel returns them to a search-result list whose buttons have silently changed from **Choose patient** to **Open patient**, with the picker heading gone. Selecting the other result now opens the dossier on Overview with no visit editor. The only recovery is to notice the header **Record visit** button and restart — which a first-time user will not necessarily infer. The verified assertion (“cancel back to the selected result”) is technically true but the screen no longer matches the task.

This is the only finding I would block a merge on.

**Suggested direction:** keep the picker active until the visit is **saved** or the picker itself is cancelled, or add an explicit “Record a visit for another patient” action next to the result list and keep the picker heading while the editor is open. Do not swap “Choose patient” to “Open patient” underneath a cancelled visit.

---

### S2 · P2 · 4b/5a · Empty state misattributes a loaded record to “not loaded”

**Where:** `components/PatientRecordsView.tsx:898`.

**Observed:** Patients → Discharged tab → header filter `Max` (Max is a loaded **Active** patient):

```text
D1. empty state text: "No matching loaded records. Try Search clinic patients."
```

The record **is** loaded; it is simply on the other directory tab. The message pushes staff into the slower clinic-wide scan and does not tell them a one-click tab switch would show Max. The same string also appears immediately after a successful admission when a stale header filter is active:

```text
J1. filter input still has value on add screen   "zzz-no-match"
J2. directory empty message                     "No matching loaded records. Try Search clinic patients."
J3. saved-admission panel present               true (patient admitted: Filtered Pet · PAT-00104)
```

The saved-admission panel prevents a total dead end, but the directory contradicts it. This is exactly the “absence vs not-yet-loaded” distinction 4b is meant to create.

---

### S3 · P2 · 4b/5a/7a · The header filter stays live while its target list is hidden

**Where:** `app/page.tsx:1595` chooses `filterLabel` only by tab; `Header.tsx:59` renders the input whenever a label exists. The admission form and the add-item form hide their lists (`hidden={showAdmission}` / `hidden={adding}`) but not the header control.

**Observed:**

```text
C1. header filter searchbox visible on Add patient screen   true
C2. patient directory visible while adding                  false
C3. admission name field visible                            true

E1. header filter visible on Add item screen                true
E2. catalog table visible while adding                      false
```

A visible, editable filter with no visible effect is a misleading interface state; it is also how a stale query survives into the post-save directory (S2/J2). On the 390 px admission screen the filter sits directly above the form, so a first-time user can reasonably type the patient's name into it instead of the form.

---

### S4 · P2 · 8a · Focus falls to `<body>` after a successful booking save

**Where:** `components/AppointmentsView.tsx:175` clears the form without moving focus or focusing the saved row.

**Observed:** Book a valid appointment, accept the review:

```text
F. focus after saved booking  { tag: "BODY",
  text: "Offline app shell is unavailable in this browser.TEST STAGING — fictional record" }
```

The `role=status` message is announced, so the outcome is not silent, but a keyboard-only user loses their place in the schedule. The same applies after saving an edit. The discard path already does this correctly (returns to “New appointment” or the originating row), so the inconsistency is easy to fix.

---

### S5 · P2 · 7a (touches Batch A 1a) · Escape + “Discard changes” does not close the inventory drawer

**Where:** `components/InventoryControlView.tsx` — `requestClose()` (line 166) serves both Escape/Close and “Cancel Edits”; the discard decision then calls `leaveEdit()` whenever `currentItem` exists, regardless of which action requested the close.

**Observed:** Open Vetmedin → Edit → change the name → press Escape → “Discard unsaved changes?” → “Discard changes”:

```text
2. drawer still open after confirming discard from Escape 1
3. mode after discard  { editing: 0, details: 1, closeButton: 1 }
4. focus after discard { tag: BUTTON, text: "Edit Item Details" }
```

The user asked to close; the explicit discard decision leaves the drawer open. This contradicts the plan's 1a acceptance (“Escape closes the innermost safe layer; one explicit discard decision for dirty changes”). “Cancel Edits” legitimately keeps the drawer open; Escape/Close should not, or the decision button should say “Discard and keep editing”.

---

### S6 · P2 · 7a · Post-save “unsaved changes” / “item changed” false positives in persisted clinics

**Status: confirmed by code inspection, not runtime-reproduced** (the demo workspace does not increment `revision`; the theme fixture's update is a no-op).

**Where:** `components/InventoryControlView.tsx:122–125, 275`.

After a successful save the handler calls `setSelectedItem(editForm)` — i.e. the pre-save snapshot with the old revision — while the inventory row now carries `saved.revision` (`app/page.tsx:535–565`). On the next “Edit Item Details”, `editForm` is the **new** current row but `selectedItemSnapshot` is still the **old** revision, so:

- `dirty = JSON.stringify(editForm) !== JSON.stringify(selectedItemSnapshot)` is `true` with **no edits**, and “Cancel Edits” prompts “Discard unsaved changes?”;
- `staleEdit` is `true`, so Delete shows “This item changed. Reopen it before confirming deletion.” even though the only writer was the user's own successful save.

This only affects persisted clinics (demo items have no revision). It should be fixed before the batch is exercised against local/real Firestore. The fix is to capture the edit-start revision separately (or refresh `selectedItemSnapshot` to the saved row) rather than comparing against the original drawer snapshot.

---

## Confirmed strengths (not defects)

These were independently re-checked rather than assumed:

- **Identity is carried by ID.** The visit picker passes `match.id`, not a name; two same-name Dobbys render distinct guardian, ID and status (screenshot + test). For persisted clinics the picker uses a server read (`loadAppointmentPatient(..., forVisit && !isDemoWorkspace)`), which is the right stale-cache behavior.
- **Cancelling does not write.** Picker cancel, picker cancel after choosing, booking discard, and the stock-alert entry produce no visit/charge/stock change. The PDF comparisons in the batch B journey support this.
- **Focus return works in the normal paths.** Closing a dossier opened from the directory returns focus to the patient button (native `<dialog>` restoration; probe A). New-appointment discard returns to “New appointment”; edit discard returns to the originating row; the header Record visit trigger regains focus after cancelling the picker. The themed inventory fixture also verifies that closing a vanished-item drawer lands focus on the list heading.
- **No hidden-write shortcut.** Read-only users get a disabled Add / Edit / Delete / Record visit, and the drawer exposes no edit action (theme fixture). The Batch B shortcuts do not bypass `canChangeRecords`.
- **Filter scope is honest once you are on a filtered view.** Labels are view-specific, Overview has no search box, the filter clears on tab change, and Clear filter restores the list. Partial/offline/error states in the clinic scan remain distinct.
- **7a numerics.** Service rows show “Service”, not `999`; unknown expiry is explicit; the preview total is separate from the real stock; removing the demo batch leaves starting stock and the real inventory PDF unchanged.
- **8a timezone.** The booking default follows the device date on both sides of Manila midnight, the form names the device zone, and the follow-up queue keeps its own Manila cutoff and contact marker.
- **Double activation** of the Overview “Book an appointment” card did not produce a second form or a spurious dialog in my probe (one form open).

---

## Theoretical / lower-confidence observations (not required for this batch)

1. **Directory status is clipped at 390 px.** `patients-after.png` shows the “IN TREATMENT” badge cut at the right edge; the doc already discloses local sideways scrolling. It is not a 5a acceptance failure, but first-time staff cannot read status without a sideways scroll. A two-line reflow or moving status under the name would fix it.
2. **Inventory dialog accessible name is generic** (“Inventory item details”, `aria-label`) rather than the item name/code shown in the `h2`. A screen-reader user hears the generic label first; for 4a's “never re-search an identified stock item”, naming the dialog with the item name/code would be stronger.
3. **Collapsed Stock alerts has no count.** The Inventory page shows only a “Stock alerts” toggle; staff entering via the sidebar cannot see whether any alerts exist without opening it. The Overview button still surfaces low stock, so this is a convenience gap, not a miss.
4. **New-booking default is today at 09:00 device time.** In an afternoon session this is already in the past and the new row will read “overdue”. This is pre-existing and not introduced by 8a, but it is worth a product decision for first-time staff.
5. **The saved-admission confirmation panel persists** above the directory after the user opens a different patient. It is inert information, not a wrong link (Open record is bound to the saved ID), but it can be mistaken for the current patient's banner.
6. **Admission/back-button availability during a pending photo upload.** `Back to patient directory` is disabled while `pendingImages > 0`. An interrupted upload could trap the user on the form. Firestore/compression normally settle quickly; no reproduction.
7. **Very short window between dashboard render and a stock sync** could remove a low-stock row before “View stock” is clicked. The clicked handler uses the row's `itemCode` and the drawer correctly reports “Item no longer available” rather than opening another row, so the safety behavior is correct.

---

## Acceptance matrix (against the plan)

| Item | Acceptance check | Result |
| --- | --- | --- |
| 4a | One activation opens booking or the specified stock item | **Pass** (11/11 test; drawer named by code/name) |
| 4a | Record visit selects the chosen ID with no save; non-editors read-only | **Pass** |
| 4a | All appointments browses the schedule; intent cleared on cancel | **Pass for picker cancel; partial for visit-editor cancel (S1)** |
| 4b | Labels match what is filtered; overview/other modules carry no hidden filter | **Pass** |
| 4b | Partial/error/offline are distinct; same-name matches distinguished; no unbounded scan | **Pass** (existing scan tests) |
| 4b | Absence vs not-yet-loaded is clear | **Fail (S2)** |
| 4b | Active filter is visible with one clear action | **Pass on list views; fails over hidden lists (S3)** |
| 5a | At 390 the first patient and Add patient are visible before intake | **Pass** |
| 5a | One activation opens intake; disclosure for optional fields; validation focus; draft survives list/dossier; sign-out drops it; saved identity + Open record | **Pass** |
| 7a | Catalog first; first row/action visible at 320/390; service never 999; unknown expiry explicit | **Pass** |
| 7a | Real catalog vs preview totals distinct; removing preview cannot change stock/PDF | **Pass** |
| 7a | Read-only drawer; vanished code shows “Item no longer available” | **Pass** (theme fixture) |
| 8a | Keyboard/touch lands in the form; date in viewport; cancel returns to the row | **Pass** |
| 8a | Review includes status/duration/notes; device zone + Manila cutoff; no automatic charge/stock/reminder | **Pass** |
| 8a | Distinct, recoverable outcome for save | **Outcome announced but focus lost (S4)** |

---

## Required corrections and acceptance criteria

### R1 (blocking, P1) — Keep the visit picker usable after a cancelled visit editor

**Acceptance**

1. Overview → Record visit → search “Dobby” → choose the Fictional Guardian / Discharged record → Cancel the visit editor without saving.
2. The picker heading, “Cancel patient selection”, and a per-result **Choose patient** action are still available (or a single, clearly named “Record a visit for another patient” action is focused); no visit, charge or stock is written.
3. Choosing the other Dobby from that state opens **that** patient's visit editor.
4. Focus remains in a meaningful picker control, not on a button whose label no longer matches the intent.

**Add a browser assertion** for the cancel-the-editor variant (the current test only covers cancel back to the result).

### R2 (P2) — Make the patients empty state truthful across tabs

**Acceptance**

1. Patients → Discharged → filter “Max” (a loaded Active patient): the empty state names the Active match and offers a one-action switch; it does not suggest clinic-wide search.
2. The clinic-search suggestion appears only when neither loaded tab has a match.
3. After an admission with a stale filter, the saved record is either visible in the restored directory or the filter is cleared; the directory must not say “No matching loaded records” while showing a successful admission.

### R3 (P2) — Do not leave an active filter over a hidden list

**Acceptance**

1. While the admission form or add-item form replaces the list, the header filter is not rendered as a live control (or is explicitly labeled as applying to the hidden list and restored/cleared on return).
2. After a successful save, the new record is visible in the restored list without a stale query hiding it.
3. A test asserts the two states (Add patient / Add item) and the post-save directory.

### R4 (P2) — Restore focus after a booking save

**Acceptance**

1. Keyboard-only: open a booking, fill it, accept the review. Focus lands on the saved appointment article or the schedule heading, and the `role=status` message is announced.
2. Performing the same on an edit keeps the same behavior; Discard keeps returning to the originating control.

### R5 (P2) — One discard decision should close when close was requested

**Acceptance**

1. Escape or Close on a dirty item → “Discard changes” closes the drawer.
2. “Cancel Edits” on the same dirty item → the decision keeps the drawer in details.
3. Focus returns to the item row or the list heading in both cases.
4. Either split the close/edit-return intents or rename the decision button to match what it does.

### R6 (P2) — Base dirty/stale decisions on the current edit, not the original snapshot

**Acceptance (persisted clinic / fixture with revision increment)**

1. Edit → change → Save → Edit → Cancel Edits with no changes produces **no** discard prompt.
2. Delete after a successful save does not report “This item changed” unless another writer changed the row.
3. Extend the theme inventory fixture (or add an emulator assertion) so `onUpdateInventoryItem` bumps the revision; the current fixture's no-op update cannot catch this.

---

## Recommended (non-blocking) follow-ups

- Name the inventory dialog with the item name/code (`aria-labelledby` the `h2`) so screen-reader users know which item opened.
- Show an alert count on the collapsed Stock alerts toggle; the dashboard already computes it.
- Reflow the directory status at 390 px so it is not clipped (disclosed limitation, but still a first-time readability cost).
- Consider a clearer post-save confirmation that includes the patient and date, not only “Appointment saved”.
- Decide whether a new booking should default to “today 09:00” when that time has passed.

---

## Re-verification checklist after corrections

1. `npm run build:staging`.
2. The 11 Batch B journeys **plus** a new assertion for R1 and R2.
3. `tests/theme.browser.test.mjs` inventory fixture with a revision-incrementing update (R5/R6).
4. Affected Chromium suites (Batch A, dossier, admission, search, appointments, billing, stock alerts, theme, offline banner, follow-up); at minimum repeat the 38-suite set used for the final spacing adjustment, and rerun the full 61 if any shared component changed.
5. `npm run test:offline:browser` and `npm run test:rules` if the inventory/appointment edit paths changed.
6. Re-check at 320/390/1440, keyboard-only, with the dossier/drawer open, and with a scrolled starting position.

**Summary:** approve the scope and architecture; do not merge until R1 is fixed and R2–R6 are either fixed or explicitly accepted by the product owner with a dated follow-up. No evidence of wrong-record selection, privilege escalation, or unintended writes was found.
