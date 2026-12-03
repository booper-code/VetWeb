# Checkout and payments

Open a patient's dossier and select **Billing**. **Patient billing** tracks charges, balances, and money the clinic has already received. It does not collect funds, issue refunds or generate tax invoices. Checkout runs in a single clinic workspace with the existing signed-in account.

## Verify an existing balance

1. Compare the displayed balance with a source the clinic trusts, such as its paper ledger or an earlier export.
2. Choose that source and enter the time the amount is accurate **through** in `Asia/Manila`. If the amount differs, enter the verified figure and the reason. Review the before/after amounts before confirming.
3. Use **Not now** if you cannot verify it. There is no automatic migration or assumption that a missing amount is zero.

A verified opening that includes activity through Nov 18 at 6 p.m. can be followed by a backdated payment received Nov 19 at 10 a.m. A payment received on or before the cutoff is blocked because it might already be reflected. If the source balance missed an earlier payment, correct the opening amount with evidence and a reason; the correction does not appear as new money collected. Opening verification and correction never change stock.

## Billing from a visit

Choose **Record visit** in the dossier header and start with the clinical notes. Visit type and time stay visible in a summary and can be edited on demand. Treatment and service items are optional: choosing one from the loaded catalog adds it at quantity one, and its quantity, price, stock effect and removal stay visible. The catalog loads in bounded pages; **Load more catalog items** adds the next page without clearing the visit draft. Medicine instructions appear beside the line; line notes and **No charge** are under **More options**. A priced line contributes to the amount shown beside **Save visit** unless you mark it **No charge**. The same summary says whether stock will move and whether the visit has no charge, will post a charge, or needs billing review. Saving records the visit, any stock used, and a ready charge together.

Closing the dossier with its close button or Escape prompts for confirmation if a visit draft has changed. Choose **Keep editing** to retain the draft.

Choose **Review billing later** to save the visit with **Billing pending**. Billing also stays pending when the opening balance needs verification, the visit falls within the verified opening period, or the visit updates two stock items. Continue recording other work as usual. Use **Pending visit charges** in **Overview** or **Review billing** on the visit in **History** to find that visit under **Billing → Pending visit charges**. The clinic-wide **Pending visit charges** panel in the **End-of-day report** opens the patient's Billing tab directly. Review the saved amount, then post it or close it without charging, with a reason. Check your source if the opening balance may already include the visit. Posting later does not deduct stock again.

If a payment has an unconfirmed result, clinical work can still be saved. Recover the payment from **Patient billing** before posting that visit’s charge. Use **Discharge** to close a patient record with visit billing history.

Use **Correct visit** on the visit in **History**. It changes the visit type or clinical notes and keeps a record of the prior values. The dossier shows **Modified** and the reason. A posted visit charge is labeled **Charge originally posted** because the billing history may have changed since; use **View billing** for the current financial status. Use the existing billing and inventory workflows for financial or stock adjustments. The clinical correction itself does not change a payment or a stock count.

## Record and correct new entries

- Record full or partial payments using the actual time, method and optional reference. Review the remaining balance before confirming. Use **Print receipt** from the saved payment; reprints keep the original payment ID and details, and identify reversed entries.
- Use **Mark paid in full** when the known outstanding balance was fully paid but some installments are not itemized. Choose the date it was fully paid in Manila and confirm the amount being cleared. This leaves already recorded payments untouched, does not print a payment receipt, and is not counted as daily collections. Reverse the entry and record it again if the settlement was wrong.
- If a save response is uncertain, **Retry same review** reuses its operation ID. If the payment posted before the response was lost, **Retry unconfirmed save** is also available after reload or sign-in when the same account reopens the same patient and clinic. It recovers the original receipt. The saved payment keeps a private recovery marker until the open view accepts its result; a disconnect or clinic change before acceptance leaves the marker in place, and a failed acknowledgement leaves it recoverable. Acknowledgement never adds another entry or changes the payment ID. Check billing history before re-entering a payment if no retry is shown. Other uncertain billing saves remain in session memory. If the patient or stock changed, reload the affected records and confirm a new review.
- **Reverse entry** preserves the mistake and reason in history. It does not issue a refund. A stock-linked charge reversal restores stock only when the original quantities were physically returned and the user explicitly confirms that return.
- For separate manual checkout charges, confirm one or two lines from the loaded catalog at a time. Use **Load more catalog items** to add the next page without clearing the current selection. Charging a medicine or supply in checkout is a new dispense. Use the visit's **Review billing** for items already dispensed through clinical activity. Items used in a checkout stock movement stay in the catalog so a future physical return can restore the original item.

## Storage and verification

New entries are clinic- and patient-scoped and append-only. Patient summaries preserve the original balance input and legacy charge history. The clinic JSON export includes `billingEntries` and `consultationCorrections`; exporting is not a restore. Shared account entries identify the signed-in account, not the individual behind it. There is no offline write queue. The demo uses fictional session-only billing data.

Local checks: `node --test tests/billing-values.test.mjs tests/billing-workflow.test.mjs`, `npm run test:rules`, and `npm run build:staging` followed by `npm run test:billing:browser`. The last check exercises the actual static export without live Firebase or image-service requests. Do not publish new rules or indexes separately from the checkout UI.

Owners and editors can use **Check ledger balance** in Billing history. It
rebuilds the balance from the posted opening, corrections, charges, payments,
settlements, and reversals and flags discrepancies without writing anything.
The online check compares the same patient ledger before and after reading up to
250 entries; a changing or larger ledger is not reported as reconciled. It
does not verify the original paper balance or provide proof against tampering.

## End-of-Day Close

Clinic members can open the **End-of-day report** from **Overview** and select a Manila business day. Collections use the received date and exclude reversed payments and unitemized settlements. Corrections appear on their recording day. Outstanding balances and **Pending visit charges** are clinic-wide and independent of the selected date. **Review billing** opens the patient's Billing tab with the pending-charge list.

**Saved clinical visits** uses the recorded actual visit timestamp, including walk-ins. Drafts and legacy records without that timestamp are excluded; older records remain available in patient history. **Completed appointments** is a separate section in scheduling-enabled builds only. **No linked treatment** there means no explicit link to a completed treatment record. Use **Load more** if a section is incomplete and **Refresh report** after changes. The report never locks a day.

Report checks: `node --test tests/end-of-day-values.test.mjs tests/end-of-day-workflow.test.mjs` and, after `npm run build:staging`, `node --test tests/end-of-day.browser.test.mjs`.
