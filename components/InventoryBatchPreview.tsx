import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import type { InventoryItem } from '@/types';
import type { InventoryLot, LotExpiry } from '@/lib/inventory-lots';
import type { InventoryLotChange, LotCommit } from '@/lib/inventory-lot-contract';
import { changeInventoryLot, readInventoryLots } from '@/lib/inventory-lot-client';
import { forgetStockReceipt, pendingStockReceipt, receiptRecoveryScope, rememberStockReceipt } from '@/lib/inventory-receipt-recovery';

export type LiveInventoryLots = {
  clinicId: string;
  uid: string;
  canEdit: boolean;
  onCommitted: (item: LotCommit['item']) => void;
};

type PreviewBatch = {
  label: string;
  quantity: number;
  purchasedOn: string;
  expiresOn: string;
};

const exampleBatch: PreviewBatch = {
  label: 'Example delivery',
  quantity: 15,
  purchasedOn: '2026-11-25',
  expiresOn: '2027-11-30',
};

const dateFormat = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

function BatchDate({ value }: { value?: string }) {
  return value
    ? <time dateTime={value}>{dateFormat.format(new Date(`${value}T00:00:00Z`))}</time>
    : 'Not recorded';
}

function BatchRow({ label, quantity, purchasedOn, expiresOn, onRemove, expiryLabel, held }: {
  label: string;
  quantity: number;
  purchasedOn?: string;
  expiresOn?: string;
  onRemove?: () => void;
  expiryLabel?: string;
  held?: boolean;
}) {
  return (
    <li className="rounded-xl border border-outline-soft bg-panel-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-content-heading">{label}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-panel-raised px-2.5 py-1 text-xs font-bold text-content-heading">
            {quantity} {quantity === 1 ? 'unit' : 'units'}
          </span>
          {held && <span className="vc-badge vc-badge-amber">On hold</span>}
          {onRemove && (
            <button type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`}
              className="vc-btn text-danger-text-deep">
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove
            </button>
          )}
        </div>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-content-hint">Purchase date</dt>
          <dd className="mt-0.5 font-medium text-content-copy"><BatchDate value={purchasedOn} /></dd>
        </div>
        <div>
          <dt className="text-xs text-content-hint">Expiry date</dt>
          <dd className="mt-0.5 font-medium text-content-copy">{expiryLabel ?? <BatchDate value={expiresOn} />}</dd>
        </div>
      </dl>
    </li>
  );
}

function formExpiry(fields: FormData): LotExpiry {
  const date = String(fields.get('expiresOn') ?? '');
  return fields.get('noExpiry') ? { kind: 'none' } : date ? { kind: 'dated', date } : { kind: 'unknown' };
}

export function InventoryBatchPreview({ item, live }: { item: InventoryItem; live?: LiveInventoryLots }) {
  const [batches, setBatches] = useState<PreviewBatch[]>(() => item.itemCode === 'ITM-00140' ? [exampleBatch] : []);
  const nextBatchNumber = useRef(1);
  const [adding, setAdding] = useState(false);
  const [lots, setLots] = useState<InventoryLot[] | null>(null);
  const [lotsRevision, setLotsRevision] = useState<number | null>(null);
  const [adjustment, setAdjustment] = useState<{ lot: InventoryLot; revision: number } | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<InventoryLotChange | null>(null);
  const [saving, setSaving] = useState(false);
  const [noExpiry, setNoExpiry] = useState(false);
  const active = useRef(false);
  const clinicId = live?.clinicId;
  const uid = live?.uid;
  const itemCode = item.itemCode;
  const revision = item.revision ?? 0;
  const receiptScope = clinicId && uid ? receiptRecoveryScope(clinicId, uid, itemCode) : null;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!receiptScope) return;
    let current = true;
    const recover = () => {
      if (!current) return;
      try {
        const saved = pendingStockReceipt(receiptScope);
        setPending(previous => previous?.kind === 'reconcile' ? previous : saved);
      } catch {
        setError('This device cannot check for an unfinished stock receipt.');
      }
    };
    void Promise.resolve().then(recover);
    window.addEventListener('storage', recover);
    return () => { current = false; window.removeEventListener('storage', recover); };
  }, [receiptScope]);
  useEffect(() => {
    if (!clinicId || !uid) return;
    let cancelled = false;
    readInventoryLots(clinicId, itemCode, { uid, assertWorkspace() {
      if (cancelled) throw new Error('Inventory access changed.');
    } }).then(rows => {
      if (!cancelled) { setLots(rows); setLotsRevision(revision); setLoadError(''); }
    }).catch(cause => {
      if (!cancelled) setLoadError(cause instanceof Error ? cause.message : 'Lots could not be read.');
    });
    return () => { cancelled = true; };
  }, [clinicId, uid, itemCode, revision, refresh]);
  const previewTotal = batches.reduce((total, batch) => total + batch.quantity, item.stock);

  async function persist(change: InventoryLotChange) {
    if (!live?.canEdit || saving) return;
    const clearPending = () => {
      if (receiptScope && change.kind === 'receive') forgetStockReceipt(receiptScope, change.operationId);
      if (active.current) setPending(receiptScope ? pendingStockReceipt(receiptScope) : null);
    };
    try {
      const saved = receiptScope ? pendingStockReceipt(receiptScope) : null;
      if (saved && saved.operationId !== change.operationId) {
        setPending(saved);
        setError('Confirm the unfinished receipt before recording another stock change.');
        return;
      }
      if (receiptScope && change.kind === 'receive') rememberStockReceipt(receiptScope, change);
    } catch {
      setError('This device cannot preserve the receipt for retry. No stock change was sent.');
      return;
    }
    setSaving(true);
    setPending(change);
    setError('');
    try {
      const result = await changeInventoryLot(live.clinicId, { uid: live.uid, assertWorkspace() {
        if (!active.current) throw new Error('Inventory view changed.');
      } }, change);
      clearPending();
      if (!active.current) return;
      setLots(result.lots);
      setLotsRevision(result.item.revision);
      setAdjustment(null);
      setAdding(false);
      setNoExpiry(false);
      live.onCommitted(result.item);
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof Error && cause.name === 'ClinicalConflictError') {
        try { clearPending(); } catch { /* Keep the same retry if browser storage is unavailable. */ }
        setRefresh(value => value + 1);
      }
      setError(cause instanceof Error ? cause.message : 'Could not confirm the stock change.');
    } finally {
      if (active.current) setSaving(false);
    }
  }

  function addBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (live) {
      const purchasedOn = String(fields.get('purchasedOn') || '');
      void persist({ kind: 'receive', itemCode, expectedRevision: revision, operationId: crypto.randomUUID(),
        quantity: Number(fields.get('quantity')), expiry: formExpiry(fields), ...(purchasedOn ? { purchasedOn } : {}) });
      return;
    }
    const batch = {
      label: `New batch ${nextBatchNumber.current++}`,
      quantity: Number(fields.get('quantity')),
      purchasedOn: String(fields.get('purchasedOn')),
      expiresOn: String(fields.get('expiresOn')),
    };
    setBatches(previous => [...previous, batch]);
    setAdding(false);
  }

  function reconcile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adjustment || adjustment.revision !== revision) return;
    const fields = new FormData(event.currentTarget);
    void persist({ kind: 'reconcile', itemCode, expectedRevision: adjustment.revision, operationId: crypto.randomUUID(),
      lotId: adjustment.lot.id, quantity: Number(fields.get('quantity')), expiry: formExpiry(fields), held: fields.has('held'),
      reason: String(fields.get('reason') ?? '') });
  }

  const existing: InventoryLot = { id: 'opening', received: item.stock, remaining: item.stock, receivedAtMs: 0,
    expiry: { kind: 'unknown' }, legacyExpiry: item.expiryDate };
  const liveRows = item.inventoryLotVersion === 1
    ? (lots ?? []).toSorted((a, b) => a.receivedAtMs - b.receivedAtMs || a.id.localeCompare(b.id))
    : [existing];
  const adjustmentLot = adjustment?.lot;
  const adjustmentStale = adjustment !== null && adjustment.revision !== revision;

  return (
    <section aria-label="Stock batches" className="space-y-4 rounded-2xl border border-outline-soft bg-panel p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-bold text-content-heading">
          <Layers className="h-4 w-4 text-brand-text" aria-hidden="true" /> Stock batches
        </h3>
        {!live && <span className="rounded-full bg-panel-raised px-2.5 py-1 text-xs font-bold text-content-copy">UI preview</span>}
      </div>
      <p className="text-sm text-content-hint">
        Keep each delivery’s quantity, purchase date, and expiry date together.
        {!live && ' Preview batches reset when you leave this view and never update the catalog.'}
      </p>
      {live && lots === null && !loadError && <p role="status">Loading stock batches…</p>}
      {loadError && <p role="alert">{loadError} <button type="button" className="vc-btn" onClick={() => setRefresh(value => value + 1)}>Retry loading</button></p>}
      {error && <p role="alert">{error}</p>}
      {pending && !saving && <button type="button" className="vc-btn" onClick={() => void persist(pending)}>Retry the same stock change</button>}
      <ul className="space-y-2">
        {live ? liveRows.map((lot, index) => <BatchRow key={lot.id}
          label={lot.id === 'opening' ? 'Existing stock — lot details unknown'
            : lot.id.startsWith('return-') ? 'Legacy return' : `Delivery ${index + 1}`}
          quantity={lot.remaining} purchasedOn={lot.purchasedOn}
          expiresOn={lot.expiry.kind === 'dated' ? lot.expiry.date : undefined}
          expiryLabel={lot.expiry.kind === 'none' ? 'Does not expire' : lot.expiry.kind === 'unknown'
            ? `Unknown${lot.legacyExpiry ? ` (legacy warning: ${lot.legacyExpiry})` : ''}` : undefined}
          held={lot.held} />) : <>
          <BatchRow label="Existing stock" quantity={item.stock} expiresOn={item.expiryDate} />
          {batches.map(batch => (
          <BatchRow key={batch.label} {...batch}
            onRemove={() => setBatches(previous => previous.filter(row => row.label !== batch.label))} />
          ))}
        </>}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-soft pt-4">
        <p role="status" className="text-sm font-bold text-content-heading">{live ? `On hand: ${item.stock}` : `Preview total: ${previewTotal}`} {(live ? item.stock : previewTotal) === 1 ? 'unit' : 'units'}</p>
        {!item.inventoryRetired && !adding && (!live || live.canEdit) && <button type="button" disabled={!!pending} onClick={() => setAdding(true)} className="vc-btn">
          <Plus className="h-4 w-4" aria-hidden="true" /> {live ? 'Receive stock' : 'Receive stock (preview)'}
        </button>}
      </div>
      {adding && (
        <form aria-label={live ? 'Receive stock' : 'Receive stock preview'} onSubmit={addBatch} className="space-y-3 rounded-xl border border-outline-soft bg-panel-subtle p-3">
          <fieldset disabled={!!pending || saving || (!!live && !live.canEdit)} className="space-y-3">
          <p className="text-sm font-bold text-content-heading">New stock batch</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block min-w-0 text-xs font-bold text-content-copy">
              Quantity
              <input name="quantity" type="number" min="1" step="1" required className="vc-input mt-1 w-full min-w-0" />
            </label>
            <label className="block min-w-0 text-xs font-bold text-content-copy">
              Purchase date
              <input name="purchasedOn" type="date" min="0001-01-01" max="9999-12-31" className="vc-input mt-1 w-full min-w-0" />
            </label>
            <label className="block min-w-0 text-xs font-bold text-content-copy">
              Expiry date
              <input name="expiresOn" type="date" disabled={noExpiry} min="0001-01-01" max="9999-12-31" className="vc-input mt-1 w-full min-w-0" />
            </label>
          </div>
          {live && <label className="block text-sm"><input type="checkbox" name="noExpiry" checked={noExpiry}
            onChange={event => setNoExpiry(event.target.checked)} /> This stock does not expire</label>}
          <p className="text-xs text-content-hint">Leave a date blank if it isn’t recorded.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => { setAdding(false); setNoExpiry(false); }} className="vc-btn">Cancel</button>
            <button type="submit" className="vc-btn vc-btn-primary">{live ? 'Save receipt' : 'Add to preview'}</button>
          </div>
          </fieldset>
        </form>
      )}
      {live?.canEdit && <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Adjust or reconcile stock</summary>
        <p className="my-2 text-content-hint">Count the units and verify the expiry before lifting a hold or adjusting a balance.</p>
        <ul>{liveRows.map((lot, index) => <li key={lot.id} className="border-t border-outline-soft py-2">
          <button type="button" className="vc-btn" disabled={!!pending || lotsRevision !== revision}
            onClick={() => setAdjustment({ lot, revision })}>
            Review {lot.id === 'opening' ? 'existing stock' : `lot ${index + 1}`} · {lot.remaining} units
          </button>
        </li>)}</ul>
        {adjustmentStale && <p role="alert">The stock changed. Review the current lot and count again before saving.</p>}
        {adjustmentLot && <form key={`${adjustmentLot.id}:${adjustment.revision}`} onSubmit={reconcile} aria-label="Reconcile stock lot">
            <fieldset disabled={!!pending || saving || adjustmentStale} className="grid gap-2 py-2">
              <label>Counted quantity <input className="vc-input" name="quantity" type="number" min="0" step="1"
                defaultValue={Number.isInteger(adjustmentLot.remaining) ? adjustmentLot.remaining : undefined} required /></label>
              <label>Verified expiry <input className="vc-input" name="expiresOn" type="date"
                defaultValue={adjustmentLot.expiry.kind === 'dated' ? adjustmentLot.expiry.date : ''} /></label>
              <label><input type="checkbox" name="noExpiry" defaultChecked={adjustmentLot.expiry.kind === 'none'} /> Does not expire</label>
              {item.inventoryRetired ? <><input type="hidden" name="held" value="true" /><p>Retired stock stays on hold.</p></>
                : <label><input type="checkbox" name="held" defaultChecked={!!adjustmentLot.legacyExpiry || adjustmentLot.held} /> Keep on hold</label>}
              <label>Reason <input className="vc-input" name="reason" maxLength={500} required /></label>
              <button type="submit" className="vc-btn">Save adjustment</button>
            </fieldset>
          </form>}
      </details>}
    </section>
  );
}
