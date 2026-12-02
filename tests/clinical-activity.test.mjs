import test from 'node:test';
import assert from 'node:assert/strict';
import { React, act, loadSource, domHarness } from './helpers/tsx-harness.mjs';

const patient = {
  id: 'patient-1', name: 'Bantay', species: 'Canine', breed: 'Aspin', gender: 'Male',
  ownerName: 'Synthetic Owner', ownerContact: '09170000000', weight: 10,
  admissionTypes: [], reason: 'Checkup', status: 'Waiting', balance: 0
};
const inventory = [
  { itemCode: 'MED-1', itemName: 'Amoxicillin', category: 'Medicine', stock: 5, buyingPrice: 10, sellingPrice: 25, threshold: 2 },
  { itemCode: 'SRV-1', itemName: 'Consultation', category: 'Service', stock: 999, buyingPrice: 0, sellingPrice: 500, threshold: 0 }
];
const existing = {
  id: 'CON-EXISTING', revision: 1, date: '11/17/2026', client: patient.ownerName, patient: patient.name,
  type: 'Vaccination', status: 'Completed', notes: 'Annual booster.',
  patientId: patient.id, occurredAt: new Date(Date.now() - 86_400_000).toISOString(),
  recordedAt: new Date().toISOString(), staffUid: 'editor-1', staffName: 'Dr. Reyes',
  treatments: [{ id: 'TRT-1', itemCode: 'MED-1', itemName: 'Amoxicillin', category: 'Medicine', quantity: 1, unitPrice: 25, dose: '1 tablet', notes: '' }],
  stockMoves: [{ itemCode: 'MED-1', quantity: 1 }]
};

const setValue = (dom, element, value) => {
  const setter = Object.getOwnPropertyDescriptor(element.constructor.prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
};

const button = (doc, name) => [...doc.querySelectorAll('button')]
  .find(element => element.textContent.trim() === name);

async function renderActivity({
  canEdit = true, onSave = async () => true, appointmentId = null, initialOccurredAt,
  onChangeVisit, consultations = [existing], onOpenBilling, onDirtyChange, catalogPageStatus, onLoadCatalog,
} = {}) {
  const dom = domHarness();
  const calls = { saves: [], toasts: [] };
  const { VisitRecorder, VisitHistoryCard } = loadSource('../../components/ClinicalActivity.tsx', {}, {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator
  });
  function Harness({ selected }) {
    const [open, setOpen] = React.useState(Boolean(appointmentId));
    return React.createElement(React.Fragment, null,
      canEdit && !open && React.createElement('button', { onClick: () => setOpen(true) }, 'Record visit'),
      open && React.createElement(VisitRecorder, {
        patient: selected, inventory, canEdit, appointmentId, initialOccurredAt,
        staffUid: 'editor-1', staffName: 'Synthetic Editor',
        catalogPageStatus, onLoadCatalog, onDirtyChange,
        onSave: draft => { calls.saves.push(draft); return onSave(draft); },
        onClose: () => setOpen(false),
        triggerToast: message => calls.toasts.push(message),
      }),
      ...consultations.map(entry => React.createElement(VisitHistoryCard, {
        key: entry.id, entry, id: entry.id, patient: selected, onChangeVisit: canEdit ? onChangeVisit : undefined,
        onOpenBilling,
      })),
    );
  }
  const render = selected => act(async () => dom.root.render(React.createElement(Harness, { selected })));
  await render(patient);
  return { dom, calls, render };
}

test('clinical activity lists existing treatments with visit and recorded times', async () => {
  const { dom } = await renderActivity();
  try {
    const text = dom.window.document.body.textContent;
    assert.match(text, /Vaccination/);
    assert.match(text, /Amoxicillin × 1/);
    assert.match(text, /Dr\. Reyes/);
    assert.match(text, /Recorded /);
  } finally { await dom.close(); }
});

test('clinical notes lead a notes-only visit that saves without adding a catalog item', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    const notes = doc.querySelector('textarea');
    const catalog = doc.querySelector('select[aria-label="Add item or service"]');
    assert.ok(notes && catalog);
    assert.ok(notes.compareDocumentPosition(catalog) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
      'clinical notes should appear before the optional catalog entry');
    assert.match(doc.body.textContent, /No charge.*No stock changes/);

    await act(() => setValue(dom, notes, 'Fictional notes-only visit.'));
    await act(async () => { await button(doc, 'Save visit').click(); });

    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].treatments.length, 0);
    assert.equal(calls.saves[0].notes, 'Fictional notes-only visit.');
    assert.match(calls.toasts.at(-1), /No stock changed/);
    assert.equal(doc.querySelector('select[aria-label="Add item or service"]'), null);
  } finally { await dom.close(); }
});

test('selecting an item adds it immediately at quantity one with price and stock visible', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    const catalog = doc.querySelector('select[aria-label="Add item or service"]');
    await act(() => setValue(dom, catalog, 'MED-1'));

    const quantity = doc.querySelector('input[aria-label="Quantity for Amoxicillin"]');
    assert.ok(quantity, 'the selected line is added without a separate Add line action');
    assert.equal(quantity.value, '1');
    assert.equal(button(doc, 'Add line'), undefined);
    assert.match(doc.body.textContent, /PHP 25\.00/);
    assert.match(doc.body.textContent, /1 stock item will be dispensed/);
    assert.match(doc.body.textContent, /Will post PHP 25\.00/);

    await act(() => setValue(dom, quantity, '2'));
    assert.match(doc.body.textContent, /PHP 50\.00/);
    assert.match(doc.body.textContent, /Will post PHP 50\.00/);

    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].treatments[0].itemCode, 'MED-1');
    assert.equal(calls.saves[0].treatments[0].quantity, 2);
    assert.match(calls.toasts.at(-1), /Stock moves were applied once/);
  } finally { await dom.close(); }
});

test('a completed appointment opens a linked form with the visit time prefilled', async () => {
  const occurredAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const { dom, calls } = await renderActivity({ appointmentId: 'APPT-1', initialOccurredAt: occurredAt });
  const doc = dom.window.document;
  try {
    assert.ok(doc.querySelector('select[aria-label="Add item or service"]'));
    assert.match(doc.body.textContent, /Linked to the completed appointment visit/);
    assert.match(doc.body.textContent, /Consultation/);
    assert.match(doc.body.textContent, /Synthetic Editor/);
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.match(calls.toasts.at(-1), /No stock changed/);
    assert.equal(calls.saves[0].appointmentId, 'APPT-1');
    // datetime-local keeps minute precision, matching what the form shows.
    assert.equal(
      Math.floor(Date.parse(calls.saves[0].occurredAt) / 60_000),
      Math.floor(Date.parse(occurredAt) / 60_000)
    );
  } finally { await dom.close(); }
});

test('read-only clinical activity shows pending billing and corrections without write controls', async () => {
  const { dom } = await renderActivity({
    canEdit: false, onChangeVisit: async () => true,
    consultations: [{ ...existing, modifiedAt: existing.recordedAt, visitBilling: { status: 'pending', amountMinor: 2500, lines: [] } }],
  });
  try {
    const doc = dom.window.document;
    assert.equal([...doc.querySelectorAll('button')]
      .some(element => /Record visit|Review billing|Correct visit/.test(element.textContent)), false);
    assert.match(doc.querySelector('article').textContent, /Modified.*Billing pending/);
  } finally { await dom.close(); }
});

test('a historical posted charge is labeled originally posted and links to current billing', async () => {
  let opened = 0;
  const { dom } = await renderActivity({
    canEdit: false,
    consultations: [{ ...existing, visitBilling: { status: 'posted', amountMinor: 2500, lines: [] } }],
    onOpenBilling: () => { opened++; },
  });
  try {
    const doc = dom.window.document;
    assert.match(doc.body.textContent, /Charge originally posted.*PHP 25\.00/);
    assert.doesNotMatch(doc.body.textContent, /\bCharge posted\b/);
    await act(() => button(doc, 'View billing').click());
    assert.equal(opened, 1);
  } finally { await dom.close(); }
});

test('invalid quantities stay visible and block saving until corrected', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'MED-1'));
    const quantity = doc.querySelector('input[aria-label="Quantity for Amoxicillin"]');

    await act(() => setValue(dom, quantity, '1.5'));
    assert.match(doc.querySelector('[role="alert"]').textContent, /whole positive quantity/);
    assert.equal(quantity.value, '1.5');
    assert.doesNotMatch(doc.body.textContent, /Will post on save|dispensed when saved|will be dispensed/,
      'an invalid quantity must not predict a charge or a stock move');
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 0);

    await act(() => setValue(dom, quantity, '9'));
    assert.match(doc.querySelector('[role="alert"]').textContent, /Only 5/);
    assert.equal(quantity.value, '9');
    assert.doesNotMatch(doc.body.textContent, /Will post on save|dispensed when saved|will be dispensed/);
    assert.match(doc.body.textContent, /Not dispensed until the quantity is valid/);
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 0);

    await act(() => setValue(dom, quantity, '2'));
    assert.match(doc.body.textContent, /Will post on save: PHP 50\.00/);
    assert.match(doc.body.textContent, /1 stock item will be dispensed exactly once/);
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].treatments[0].quantity, 2);
  } finally { await dom.close(); }
});

test('a quantity above the supported maximum is disclosed before save', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'SRV-1'));
    const quantity = doc.querySelector('input[aria-label="Quantity for Consultation"]');

    await act(() => setValue(dom, quantity, '10001'));
    assert.match(doc.querySelector('[role="alert"]').textContent, /at most 10,000 per line/);
    assert.match(doc.body.textContent, /Check the line quantities before saving/);
    assert.doesNotMatch(doc.body.textContent, /Will post on save/);
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 0);
    assert.match(doc.querySelector('[role="alert"]').textContent, /whole positive quantities/);

    await act(() => setValue(dom, quantity, '10000'));
    assert.match(doc.body.textContent, /Will post on save: PHP 5,000,000\.00/);
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].treatments[0].quantity, 10000);
  } finally { await dom.close(); }
});

test('Grooming keeps supplies and services selectable, and a no-charge line is saved', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    await act(() => button(doc, 'Edit visit details').click());
    const type = [...doc.querySelectorAll('label')].find(label => label.textContent.trim().startsWith('Visit type'));
    await act(() => setValue(dom, type.querySelector('select'), 'Grooming'));
    const item = doc.querySelector('select[aria-label="Add item or service"]');
    assert.deepEqual([...item.options].slice(1).map(option => option.value).sort(), ['MED-1', 'SRV-1']);

    await act(() => setValue(dom, item, 'MED-1'));
    await act(() => button(doc, 'More options for Amoxicillin').click());
    const noCharge = doc.querySelector('[aria-label="No charge for Amoxicillin"]');
    assert.ok(noCharge, 'a priced line can be explicitly waived');
    await act(() => noCharge.click());
    assert.match(doc.body.textContent, /No charge/);

    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves[0].type, 'Grooming');
    assert.equal(calls.saves[0].treatments[0].noCharge, true);
  } finally { await dom.close(); }
});

test('medicine instructions and other annotations are available in context', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'MED-1'));

    const instructions = doc.querySelector('input[aria-label="Instructions for Amoxicillin"]');
    assert.ok(instructions, 'medicine instructions are shown beside the added line');
    await act(() => setValue(dom, instructions, '1 tablet after food'));

    await act(() => button(doc, 'More options for Amoxicillin').click());
    const note = doc.querySelector('input[aria-label="Note for Amoxicillin"]');
    assert.ok(note);
    await act(() => setValue(dom, note, 'Finish the course'));

    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].treatments[0].dose, '1 tablet after food');
    assert.equal(calls.saves[0].treatments[0].notes, 'Finish the course');
  } finally { await dom.close(); }
});

test('the save summary says when a charge posts, needs review, or has no charge', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'SRV-1'));
    assert.match(doc.body.textContent, /Will post PHP 500\.00/);
    assert.match(doc.body.textContent, /No stock changes/);

    const defer = doc.querySelector('input[aria-label="Review billing later"]');
    assert.ok(defer);
    await act(() => defer.click());
    assert.match(doc.body.textContent, /Needs billing review after saving/);
    assert.match(doc.body.textContent, /No stock changes/);

    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves[0].deferBilling, true);
  } finally { await dom.close(); }
});

test('visit details stay visible in the summary and open on demand for editing', async () => {
  const { dom, calls } = await renderActivity();
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    assert.match(doc.body.textContent, /Bantay/);
    assert.match(doc.body.textContent, /Consultation/);
    assert.match(doc.body.textContent, /Synthetic Editor/);
    assert.equal(doc.querySelector('input[type="datetime-local"]'), null);

    await act(() => button(doc, 'Edit visit details').click());
    const time = doc.querySelector('input[type="datetime-local"]');
    assert.ok(time);
    await act(() => setValue(dom, time, ''));
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.match(doc.querySelector('[role="alert"]').textContent, /valid visit date and time/);
    assert.ok(doc.querySelector('input[type="datetime-local"]'), 'validation keeps the visit details open');

    await act(() => setValue(dom, time, '2026-11-19T08:00'));
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 1);
    assert.equal(Math.floor(Date.parse(calls.saves[0].occurredAt) / 60_000),
      Math.floor(Date.parse('2026-11-19T08:00') / 60_000));
  } finally { await dom.close(); }
});

test('retry keeps the reviewed billing decision if the opening was verified after an uncertain save', async () => {
  const { dom, calls, render } = await renderActivity({ onSave: async () => { throw new Error('Result not confirmed'); } });
  const doc = dom.window.document;
  try {
    await render({ ...patient, balance: 100 });
    await act(() => button(doc, 'Record visit').click());
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'SRV-1'));
    await act(async () => { await button(doc, 'Save visit').click(); });
    await render({ ...patient, balance: 100, billing: { cutoffKind: 'reviewed', cutoffMs: 0, balanceMinor: 10000 } });
    await act(async () => { await button(doc, 'Save visit').click(); });
    assert.equal(calls.saves.length, 2);
    assert.equal(calls.saves[0].deferBilling, true);
    assert.deepEqual(calls.saves[1], calls.saves[0]);
  } finally { await dom.close(); }
});

test('the visit form reports dirty drafts and loads more catalog items without clearing them', async () => {
  const dirty = [], loads = [];
  const { dom } = await renderActivity({
    onDirtyChange: value => dirty.push(value), onLoadCatalog: () => loads.push(true),
    catalogPageStatus: { busy: false, hasMore: true, loaded: true, error: '' },
  });
  const doc = dom.window.document;
  try {
    await act(() => button(doc, 'Record visit').click());
    assert.match(doc.body.textContent, /loaded catalog/);
    assert.doesNotMatch(doc.body.textContent, /full catalog stays available/);
    assert.equal(dirty.at(-1), false);

    const notes = doc.querySelector('textarea');
    await act(() => setValue(dom, notes, 'Draft that must survive catalog paging.'));
    await act(() => setValue(dom, doc.querySelector('select[aria-label="Add item or service"]'), 'MED-1'));
    assert.equal(dirty.at(-1), true);

    await act(() => button(doc, 'Load more catalog items').click());
    assert.equal(loads.length, 1);
    assert.equal(notes.value, 'Draft that must survive catalog paging.');
    assert.ok(doc.querySelector('input[aria-label="Quantity for Amoxicillin"]'));

    await act(() => setValue(dom, notes, ''));
    assert.equal(dirty.at(-1), true, 'the selected catalog line is still an unsaved change');
    await act(() => doc.querySelector('[aria-label="Remove Amoxicillin"]').click());
    assert.equal(dirty.at(-1), false);
  } finally { await dom.close(); }
});
