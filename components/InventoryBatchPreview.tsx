import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import type { InventoryItem } from '@/types';
import type { InventoryLot, LotExpiry } from '@/lib/inventory-lots';
import type { InventoryLotChange, LotCommit } from '@/lib/inventory-lot-contract';
import { changeInventoryLot, readCommittedStockChange, readInventoryLots } from '@/lib/inventory-lot-client';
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

function BatchRow({ label, quantity, purchasedOn, expiresOn, onRemove, expiryLabel, held, edit, children }: {
  label: string;
  quantity: number;
  purchasedOn?: string;
  expiresOn?: string;
  onRemove?: () => void;
  expiryLabel?: string;
  held?: boolean;
  edit?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="rounded-xl border border-outline-soft bg-panel-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="break-words text-sm font-bold text-content-heading">{label}</p>
          {edit}
        </div>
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
      {children}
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
        setPending(previous => previous && previous.kind !== 'receive' ? previous : saved);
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

  function clearPending(change: InventoryLotChange) {
    if (receiptScope && change.kind === 'receive') forgetStockReceipt(receiptScope, change.operationId);
    if (active.current) setPending(receiptScope ? pendingStockReceipt(receiptScope) : null);
  }

  function applyCommit(change: InventoryLotChange, result: LotCommit) {
    clearPending(change);
    if (!active.current) return;
    setLots(result.lots);
    setLotsRevision(result.item.revision);
    setAdjustment(null);
    setAdding(false);
    setNoExpiry(false);
    setError('');
    live?.onCommitted(result.item);
  }

  const applyRecoveredCommit = useEffectEvent((change: InventoryLotChange, result: LotCommit) => {
    if (!saving && pending === change) applyCommit(change, result);
  });

  useEffect(() => {
    if (!pending || saving || !clinicId || !uid) return;
    let cancelled = false;
    // A lost response can leave a committed operation in recovery. Only a
    // matching server record can settle it without replaying the original write.
    void readCommittedStockChange(clinicId, { uid, assertWorkspace() {
      if (cancelled) throw new Error('Inventory view changed.');
    } }, pending).then(result => {
      if (!cancelled && result) applyRecoveredCommit(pending, result);
    }).catch(() => {
      // Keep the saved operation available for same-ID retry.
    });
    return () => { cancelled = true; };
  }, [clinicId, uid, pending, saving]);

  async function persist(change: InventoryLotChange) {
    if (!live?.canEdit || saving) return;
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
      applyCommit(change, result);
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof Error && cause.name === 'ClinicalConflictError') {
        try { clearPending(change); } catch { /* Keep the same retry if browser storage is unavailable. */ }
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
      name: String(fields.get('name') ?? ''), purchasedOn: String(fields.get('purchasedOn') ?? '') || null,
      reason: String(fields.get('reason') ?? '') });
  }

  function deleteBatch(form: HTMLFormElement | null, label: string) {
    if (!form || !adjustment || adjustment.revision !== revision || adjustment.lot.deletable !== true) return;
    const reason = form.elements.namedItem('reason') as HTMLInputElement;
    if (!reason.reportValidity()) {
      reason.focus();
      return;
    }
    if (!window.confirm(`Delete ${label}? This permanently removes its remaining units from stock.`)) return;
    void persist({ kind: 'delete', itemCode, expectedRevision: revision, operationId: crypto.randomUUID(),
      lotId: adjustment.lot.id, reason: reason.value });
  }

  const existing: InventoryLot = { id: 'opening', received: item.stock, remaining: item.stock, receivedAtMs: 0,
    expiry: { kind: 'unknown' }, legacyExpiry: item.expiryDate };
  const liveRows = lots && (item.inventoryLotVersion === 1 || lots.length > 0)
    ? lots.toSorted((a, b) => a.receivedAtMs - b.receivedAtMs || a.id.localeCompare(b.id))
    : [existing];
  const adjustmentStale = adjustment !== null && adjustment.revision !== revision;
  let deliveryNumber = 0;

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
      {pending && !saving && <div className="space-y-2">
        <p role="status">Confirm this stock change before editing batches or receiving more stock.</p>
        {live?.canEdit && <button type="button" className="vc-btn" onClick={() => void persist(pending)}>Retry the same stock change</button>}
      </div>}
      <ul className="space-y-2">
        {live ? liveRows.map(lot => {
          const defaultName = lot.id === 'opening' ? 'Existing stock — lot details unknown'
            : lot.id.startsWith('return-') ? 'Legacy return' : `Delivery ${++deliveryNumber}`;
          const label = lot.name ?? defaultName;
          const editor = adjustment?.lot.id === lot.id ? adjustment : null;
          const reviewed = editor?.lot;
          const canDelete = reviewed?.deletable === true && !item.inventoryRetired;
          return <BatchRow key={lot.id} label={label} quantity={lot.remaining} purchasedOn={lot.purchasedOn}
            expiresOn={lot.expiry.kind === 'dated' ? lot.expiry.date : undefined}
            expiryLabel={lot.expiry.kind === 'none' ? 'Does not expire' : lot.expiry.kind === 'unknown'
              ? `Unknown${lot.legacyExpiry ? ` (legacy warning: ${lot.legacyExpiry})` : ''}` : undefined}
            held={lot.held}
            edit={live.canEdit && <button type="button" aria-label={`Edit ${label}`} aria-expanded={!!reviewed}
              disabled={!!pending || lotsRevision !== revision}
              className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs font-medium text-content-copy hover:bg-panel-raised disabled:opacity-50"
              onClick={() => {
                setAdding(false);
                setNoExpiry(lot.expiry.kind === 'none');
                setAdjustment(reviewed && !adjustmentStale ? null : { lot, revision });
              }}>
              <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
            </button>}>
            {editor && reviewed && live.canEdit && <form key={`${lot.id}:${editor.revision}`} onSubmit={reconcile}
              aria-label="Edit stock batch" className="mt-3 space-y-2 border-t border-outline-soft pt-3 text-sm">
              {adjustmentStale && <p role="alert">The stock changed. Review the current lot and count again before saving.</p>}
              <fieldset disabled={!!pending || saving || adjustmentStale} className="space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="min-w-0">Batch name <input className="vc-input w-full" name="name" maxLength={100}
                    placeholder={defaultName} defaultValue={reviewed.name} /></label>
                  <label className="min-w-0">Counted quantity <input className="vc-input w-full" name="quantity" type="number" min="0" step="1"
                    defaultValue={Number.isInteger(reviewed.remaining) ? reviewed.remaining : undefined} required /></label>
                  <label className="min-w-0">Purchase date <input className="vc-input w-full" name="purchasedOn" type="date"
                    min="0001-01-01" max="9999-12-31" defaultValue={reviewed.purchasedOn} /></label>
                  <label className="min-w-0">Expiry date <input className="vc-input w-full" name="expiresOn" type="date"
                    min="0001-01-01" max="9999-12-31" disabled={noExpiry}
                    defaultValue={reviewed.expiry.kind === 'dated' ? reviewed.expiry.date : ''} /></label>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <label><input type="checkbox" name="noExpiry" checked={noExpiry}
                    onChange={event => setNoExpiry(event.target.checked)} /> Does not expire</label>
                  {item.inventoryRetired ? <><input type="hidden" name="held" value="true" /><p>Retired stock stays on hold.</p></>
                    : <label><input type="checkbox" name="held" defaultChecked={reviewed.held ?? !!reviewed.legacyExpiry} /> Keep on hold</label>}
                </div>
                <label className="block">Reason <input className="vc-input w-full" name="reason" maxLength={500} pattern={'.*\\S.*'} required /></label>
                {!canDelete && <p className="text-xs text-content-hint">This batch must stay on record. Use an adjustment to correct its count.</p>}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {canDelete && <button type="button" className="vc-btn mr-auto text-danger-text-deep"
                    onClick={event => deleteBatch(event.currentTarget.form, label)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete batch
                  </button>}
                  <button type="submit" className="vc-btn vc-btn-primary">Save adjustment</button>
                </div>
              </fieldset>
              <button type="button" className="vc-btn" disabled={!!pending} onClick={() => setAdjustment(null)}>Cancel</button>
            </form>}
          </BatchRow>;
        }) : <>
          <BatchRow label="Existing stock" quantity={item.stock} expiresOn={item.expiryDate} />
          {batches.map(batch => (
          <BatchRow key={batch.label} {...batch}
            onRemove={() => setBatches(previous => previous.filter(row => row.label !== batch.label))} />
          ))}
        </>}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-soft pt-4">
        <p role="status" className="text-sm font-bold text-content-heading">{live ? `On hand: ${item.stock}` : `Preview total: ${previewTotal}`} {(live ? item.stock : previewTotal) === 1 ? 'unit' : 'units'}</p>
        {!item.inventoryRetired && !adding && (!live || live.canEdit) && <button type="button" disabled={!!pending}
          onClick={() => { setAdjustment(null); setNoExpiry(false); setAdding(true); }} className="vc-btn">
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
    </section>
  );
}
