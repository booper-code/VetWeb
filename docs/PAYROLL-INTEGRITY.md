# Payroll integrity

Payroll administration is owner-only. Members retain the staff roster and
ordinary clinic work. Pay rates, compensation snapshots, periods, approvals and
previews, advances, payouts, reversals, corrections, payout limits, summaries,
reservations, ledger, and ledger metadata require the clinic Owner in the app,
Firestore rules, and the trusted service.

Payroll approvals and money movements use the authenticated `/payroll` route
on the existing inventory service. Firestore still stores the clinic's
append-only payroll ledger, period payout limits, and period-close summary.
The service verifies the clinic Owner inside each transaction. Direct client
writes to payroll money records are disabled by the matching rules.

## Settlement and coverage

- Approval reviews show the gross pay, the optional advance deduction, older
  payments applied to this period, and the net cash limit. An approval reserves
  the selected deduction but does not settle the advance. The first confirmed
  payout, including a deduction-only payout, posts the deduction once. Later
  installments count only the cash paid. Outstanding advances, cash repayments,
  and payroll deductions remain distinguishable in the ledger. Payments apply
  to the oldest outstanding advance first; reversals restore the original
  allocations.
- Approved date ranges are inclusive and checked per employee, including
  closed periods. Period dates can still be drafted freely, and consecutive
  ranges and different employees do not block one another.
- Corrections preserve original entries. Reverse a recorded payout only after
  confirming the actual cash recovery (if any) and entering a reason. A reversed
  deduction becomes outstanding again. Void an incorrect approval after all its
  payouts have been reversed; voiding releases its reservation and coverage.
  Any older cash payments merely assigned to the voided approval become
  available for reassignment. Create a fresh draft to replace a voided approval.
- A closed period stays closed. If a recorded payout is reversed after the
  close, only the reversed cash amount and its original advance deduction are
  reopened for a correction payout. It requires a reason, is marked as a
  closed-period correction in the ledger, and cannot exceed the amount reopened;
  other installments and the period's closure remain intact. Ordinary payouts
  still require an open period. This is a narrow correction, not a reopening of
  the period; use a new period for any new pay.

## Local verification and rollout

Use `npm run test:rules` with the local demo emulators. Rehearse the app, the
service and matching rules together in an isolated project. Configure
`NEXT_PUBLIC_PAYROLL_ENDPOINT` with the service's `/payroll` URL alongside the
service's existing project and exact app-origin settings.

Before switching an existing clinic, back up the ledger, limits, summaries and
reconciliation documents as the Owner. Member JSON exports omit owner-only
payroll collections. In Staff & Payroll, use **Check overlapping approvals** to
find shared dates, including closed periods. Compare advances and repayments
against payroll evidence for any off-ledger salary deductions.
The old ledger did not identify salary deductions, so their amounts cannot be
inferred from old payouts. Keep the original entries; record the verified
historical amount using the Owner's **Reconcile historical advances** action.
An ambiguous employee's records are blocked from new approval or payout until
reviewed. Resolve overlapping approvals from the original records and trace any
duplicate cash payments before reversing them. Older payouts without a matching
limit, unrecovered cash, or an already-incorrect legacy balance require
reconciliation against the clinic's payroll records before making a correction.
