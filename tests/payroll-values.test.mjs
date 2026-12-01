import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { basePayForPeriod, payrollBalanceForPeriod, payrollAdvanceObligations } = loadSource('../../lib/payroll.ts', {
  '@/lib/firebase': {}, '@/lib/clinical-mutations': {},
});
const monthly = { payBasis: 'monthly', rate: 21000 };
const period = (startDate, endDate) => ({ startDate, endDate });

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
