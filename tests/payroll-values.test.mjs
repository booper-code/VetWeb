import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { basePayForPeriod, payrollBalanceForPeriod, payrollAdvanceObligations, closedPeriodCorrectionState,
  payrollCompensationFromData } = loadSource('../../lib/payroll.ts', {
    '@/lib/firebase': {}, '@/lib/clinical-mutations': {},
  });
const monthly = { payBasis: 'monthly', rate: 21000 };
const period = (startDate, endDate) => ({ startDate, endDate });

test('approval freezes the gross before a later rate change and closure', () => {
  const approved = {
    baseMinor: 250000, payBasis: 'daily', rate: 500,
    approvedMinor: 210000, advanceDeductionMinor: 40000, confirmationId: 'approval'
  };
  const entries = [
    { id: 'advance', seq: 1, staffId: 'staff', type: 'advance', amount: 400 },
    { id: 'payout', seq: 2, staffId: 'staff', type: 'payout', amount: 2100, periodId: 'period',
      advanceDeductionMinor: 40000 },
  ];
  for (const status of ['open', 'closed']) {
    const balance = payrollBalanceForPeriod({ payBasis: 'daily', rate: 600 },
      { id: 'period', status, ...period('2026-12-21', '2026-12-25') }, entries, 'staff', 40000, approved);
    assert.equal(balance.base, 2500, `${status}: approved PHP 2,500 gross is preserved`);
    assert.equal(balance.baseRecorded, true);
    assert.equal(balance.approvedMinor, 210000, `${status}: PHP 2,100 cash limit is preserved`);
    assert.equal(balance.remaining, 0);
  }
});

test('a closed payroll without a frozen approval never invents a base from the current profile', () => {
  const closed = { id: 'legacy', status: 'closed', ...period('2026-12-21', '2026-12-25') };
  const balance = payrollBalanceForPeriod({ payBasis: 'daily', rate: 600 }, closed, [], 'staff');
  assert.equal(balance.base, null);
  assert.equal(balance.baseRecorded, false, 'no historical rate was recorded');
  assert.equal(balance.approvedMinor, null);
  assert.equal(balance.remaining, null);

  const legacyFields = payrollCompensationFromData({ approvedMinor: 210000, paidMinor: 0 });
  assert.equal(legacyFields, null, 'legacy limit fields alone do not prove the gross');
  const withLegacyFields = payrollBalanceForPeriod({ payBasis: 'daily', rate: 600 }, closed, [], 'staff', 0, legacyFields);
  assert.equal(withLegacyFields.base, null);
  assert.equal(withLegacyFields.baseRecorded, false);
});

test('an open payroll follows the current profile until it is closed', () => {
  const open = { id: 'open', status: 'open', ...period('2026-12-21', '2026-12-25') };
  assert.equal(payrollBalanceForPeriod({ payBasis: 'daily', rate: 500 }, open, [], 'staff').base, 2500);
  assert.equal(payrollBalanceForPeriod({ payBasis: 'daily', rate: 600 }, open, [], 'staff').base, 3000);
  assert.equal(payrollBalanceForPeriod(undefined, open, [], 'staff').base, null,
    'an absent profile has no known base');
});

test('missing, null, empty and incomplete compensation fields stay unknown', () => {
  assert.equal(payrollCompensationFromData(undefined), null);
  assert.equal(payrollCompensationFromData({}), null);
  assert.equal(payrollCompensationFromData({ baseMinor: null }), null);
  assert.equal(payrollCompensationFromData({ baseMinor: '' }), null);
  assert.equal(payrollCompensationFromData({ approvedMinor: 210000, advanceDeductionMinor: 40000 }), null,
    'a missing gross is never reconstructed from the limit and deduction');
  assert.deepEqual(structuredClone(payrollCompensationFromData({ baseMinor: 250000, rate: null, payBasis: '' })), {
    baseMinor: 250000,
  });
  assert.equal(payrollCompensationFromData({ baseMinor: 250000, approvedMinor: 210000 }).advanceDeductionMinor,
    undefined, 'a missing deduction stays unknown');
  assert.deepEqual(structuredClone(payrollCompensationFromData({
    baseMinor: 250000, rate: 500, payBasis: 'daily', approvedMinor: 210000,
    advanceDeductionMinor: 40000, confirmationId: 'approval'
  })), {
    baseMinor: 250000, rate: 500, payBasis: 'daily', approvedMinor: 210000,
    advanceDeductionMinor: 40000, confirmationId: 'approval'
  });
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
