import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { basePayForPeriod, payrollBalanceForPeriod, payrollAdvanceObligations, closedPeriodCorrectionState,
  payrollCompensationSnapshot } = loadSource('../../lib/payroll.ts', {
    '@/lib/firebase': {}, '@/lib/clinical-mutations': {},
  });
const monthly = { payBasis: 'monthly', rate: 21000 };
const period = (startDate, endDate) => ({ startDate, endDate });

test('a closed payroll keeps its compensation snapshot after the profile changes and the employee is deactivated', () => {
  const open = { id: 'closed', status: 'open', ...period('2026-12-21', '2026-12-25') };
  const compensations = payrollCompensationSnapshot([{ id: 'staff' }],
    { staff: { payBasis: 'daily', rate: 1000 } }, open);
  assert.deepEqual(structuredClone(compensations), {
    staff: { baseMinor: 500000, payBasis: 'daily', rate: 1000 },
  });

  const closed = { ...open, status: 'closed', compensations };
  const changedProfile = { payBasis: 'daily', rate: 1200 };
  const balance = payrollBalanceForPeriod(changedProfile, closed, [], 'staff');
  assert.equal(balance.base, 5000, 'the closed five-day rate stays PHP 5,000');
  assert.equal(balance.baseRecorded, true);
  assert.equal(balance.remaining, 5000, 'an inactive employee keeps the historical balance');
});

test('a closed payroll without stored compensation never invents a base from the current profile', () => {
  const closed = { id: 'legacy', status: 'closed', ...period('2026-12-21', '2026-12-25') };
  const balance = payrollBalanceForPeriod({ payBasis: 'daily', rate: 1200 }, closed, [], 'staff');
  assert.equal(balance.base, 0);
  assert.equal(balance.baseRecorded, false, 'no historical rate was recorded');
  assert.equal(balance.remaining, 0);

  const legacyLimit = { approvedMinor: 480000, paidMinor: 100000, advanceDeductionMinor: 20000 };
  const entries = [{ id: 'paid', seq: 1, staffId: 'staff', type: 'payout', amount: 1000, periodId: 'legacy' }];
  const withLimit = payrollBalanceForPeriod({ payBasis: 'daily', rate: 1200 }, closed, entries, 'staff', 0, legacyLimit);
  assert.equal(withLimit.base, 5000, 'the approved limit preserves the original gross base');
  assert.equal(withLimit.baseRecorded, true);
  assert.equal(withLimit.remaining, 4000);
});

test('an open payroll follows the current profile until it is closed', () => {
  const open = { id: 'open', status: 'open', ...period('2026-12-21', '2026-12-25') };
  assert.equal(payrollBalanceForPeriod({ payBasis: 'daily', rate: 1000 }, open, [], 'staff').base, 5000);
  assert.equal(payrollBalanceForPeriod({ payBasis: 'daily', rate: 1200 }, open, [], 'staff').base, 6000);
});

test('monthly and daily payroll use calendar days regardless of device timezone', () => {
  const original = process.env.TZ;
  try {
    for (const zone of ['Asia/Manila', 'UTC', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      assert.equal(basePayForPeriod(monthly, period('2026-11-01', '2026-11-30')), 21000, zone);
      assert.equal(basePayForPeriod(monthly, period('2026-11-01', '2026-11-15')), 10000, zone);
      assert.equal(basePayForPeriod({ payBasis: 'daily', rate: 1000 }, period('2026-10-30', '2026-11-02')), 2000, zone);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('payroll rejects impossible or reversed dates and counts leap day', () => {
  assert.equal(basePayForPeriod(monthly, period('2026-02-29', '2026-03-01')), 0);
  assert.equal(basePayForPeriod(monthly, period('2026-11-30', '2026-11-01')), 0);
  assert.equal(basePayForPeriod({ payBasis: 'monthly', rate: 21000 }, period('2024-02-29', '2024-02-29')), 1000);
});

test('monthly payroll prorates each month in a cross-month period by its own working days', () => {
  // October has 22 weekdays and November has 21. The period includes
  // one weekday in each month.
  const profile = { payBasis: 'monthly', rate: 46200 };
  assert.equal(basePayForPeriod(profile, period('2026-10-30', '2026-11-02')), 4300);
  assert.equal(basePayForPeriod(profile, period('2026-10-01', '2026-11-30')), 92400);
});

test('a later payroll sees only the portion of an advance that was not withheld', () => {
  const entries = [
    { seq: 1, staffId: 'staff', type: 'advance', amount: 500 },
    { seq: 2, staffId: 'staff', type: 'payout', amount: 4800, periodId: 'first', advanceDeductionMinor: 20000 }
  ];
  const next = payrollBalanceForPeriod({ payBasis: 'daily', rate: 1000 },
    { id: 'second', ...period('2026-11-09', '2026-11-13') }, entries, 'staff');
  assert.equal(next.advance, 300);
});

test('payout reversal restores the original advance even after a later repayment', () => {
  const entries = [
    { id: 'old', seq: 1, staffId: 'staff', type: 'advance', amount: 200 },
    { id: 'new', seq: 2, staffId: 'staff', type: 'advance', amount: 300 },
    { seq: 3, staffId: 'staff', type: 'payout', advanceDeductionMinor: 25000,
      advanceAllocations: [{ advanceId: 'old', minor: 20000 }, { advanceId: 'new', minor: 5000 }] },
    { seq: 4, staffId: 'staff', type: 'repayment', amount: 100 },
    { seq: 5, staffId: 'staff', type: 'payout-reversal', advanceDeductionMinor: -25000,
      advanceAllocations: [{ advanceId: 'old', minor: -20000 }, { advanceId: 'new', minor: -5000 }] },
  ];
  assert.deepEqual(structuredClone(payrollAdvanceObligations(entries, 'staff')), [
    { advanceId: 'old', minor: 20000 }, { advanceId: 'new', minor: 20000 },
  ]);
});

test('a closed-period reversal reopens only the reversed installment for correction', () => {
  const closed = { id: 'closed', status: 'closed', ...period('2026-11-09', '2026-11-15') };
  const entries = [
    { id: 'valid', seq: 1, staffId: 'staff', type: 'payout', amount: 400, periodId: 'closed' },
    { id: 'reversed', seq: 2, staffId: 'staff', type: 'payout', amount: 600, periodId: 'closed' },
    { id: 'reversal', seq: 3, staffId: 'staff', type: 'payout-reversal', amount: 600, periodId: 'closed',
      reversesEntryId: 'reversed' },
  ];
  const limit = { approvedMinor: 100000, paidMinor: 40000, advanceDeductionMinor: 0, deductionPosted: true };
  assert.deepEqual(structuredClone(closedPeriodCorrectionState(closed, limit, entries, 'staff')),
    { availableMinor: 60000, pendingDeductionMinor: 0 });
  assert.equal(payrollBalanceForPeriod(undefined, closed, entries, 'staff').paidMinor, 40000,
    'the untouched installment remains paid');

  const partial = [...entries, { id: 'partial-fix', seq: 4, staffId: 'staff', type: 'payout',
    amount: 250, periodId: 'closed', closedPeriodCorrection: true }];
  assert.equal(closedPeriodCorrectionState(closed, { ...limit, paidMinor: 65000 }, partial, 'staff').availableMinor, 35000);
  assert.equal(payrollBalanceForPeriod(undefined, closed, partial, 'staff').paidMinor, 65000);

  const partialReversed = [...partial, { id: 'partial-fix-reversal', seq: 5, staffId: 'staff',
    type: 'payout-reversal', amount: 250, periodId: 'closed', reversesEntryId: 'partial-fix' }];
  assert.equal(closedPeriodCorrectionState(closed, { ...limit, paidMinor: 40000 }, partialReversed, 'staff').availableMinor,
    60000, 'a reversed correction becomes available again');
});

test('closed-period correction ignores ordinary balances and open periods', () => {
  const closed = { id: 'closed', status: 'closed', ...period('2026-11-09', '2026-11-15') };
  const open = { ...closed, status: 'open' };
  const limit = { approvedMinor: 100000, paidMinor: 0 };
  const reversal = [{ id: 'reversal', seq: 1, staffId: 'staff', type: 'payout-reversal',
    amount: 600, periodId: 'closed', reversesEntryId: 'missing' }];
  assert.deepEqual(structuredClone(closedPeriodCorrectionState(closed, limit, [], 'staff')),
    { availableMinor: 0, pendingDeductionMinor: 0 }, 'no reversed payout, no correction');
  assert.deepEqual(structuredClone(closedPeriodCorrectionState(open, limit, reversal, 'staff')),
    { availableMinor: 0, pendingDeductionMinor: 0 }, 'open periods use normal payouts');
});

test('a reversed deduction-only payout can post its deduction again after close', () => {
  const closed = { id: 'closed', status: 'closed', ...period('2026-11-09', '2026-11-15') };
  const entries = [
    { id: 'deduction', seq: 1, staffId: 'staff', type: 'payout', amount: 0, periodId: 'closed',
      advanceDeductionMinor: 50000 },
    { id: 'deduction-reversal', seq: 2, staffId: 'staff', type: 'payout-reversal', amount: 0, periodId: 'closed',
      advanceDeductionMinor: -50000, reversesEntryId: 'deduction' },
  ];
  const limit = { approvedMinor: 0, paidMinor: 0, advanceDeductionMinor: 50000, deductionPosted: false };
  assert.deepEqual(structuredClone(closedPeriodCorrectionState(closed, limit, entries, 'staff')),
    { availableMinor: 0, pendingDeductionMinor: 50000 });
});
