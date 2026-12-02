import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSource } from './helpers/tsx-harness.mjs';

const { backupCollectionsFor } = loadSource('../../lib/backup.ts', { '@/lib/firebase': {} });

test('member exports omit owner-only payroll data while owner exports retain it', () => {
  const owner = backupCollectionsFor('owner');
  const member = backupCollectionsFor('member');

  for (const name of ['payProfiles', 'payrollPeriods', 'payrollLedger', 'payrollMeta']) {
    assert.equal(owner.includes(name), true, `owner export keeps ${name}`);
    assert.equal(member.includes(name), false, `member export omits ${name}`);
  }
  for (const name of ['staff', 'patients', 'consultations', 'appointments', 'billingEntries', 'auditEvents']) {
    assert.equal(member.includes(name), true, `member export keeps ${name}`);
  }
  assert.equal(backupCollectionsFor(null).includes('payrollLedger'), false);
});
