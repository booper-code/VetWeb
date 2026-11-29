import { useRef, useState, type FormEvent } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import type { InventoryItem } from '@/types';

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

function BatchRow({ label, quantity, purchasedOn, expiresOn, onRemove }: {
  label: string;
  quantity: number;
  purchasedOn?: string;
  expiresOn?: string;
  onRemove?: () => void;
}) {
  return (
    <li className="rounded-xl border border-outline-soft bg-panel-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-content-heading">{label}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-panel-raised px-2.5 py-1 text-xs font-bold text-content-heading">
            {quantity} {quantity === 1 ? 'unit' : 'units'}
          </span>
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
          <dd className="mt-0.5 font-medium text-content-copy"><BatchDate value={expiresOn} /></dd>
        </div>
      </dl>
    </li>
  );
}

export function InventoryBatchPreview({ item }: { item: InventoryItem }) {
  const [batches, setBatches] = useState<PreviewBatch[]>(() => item.itemCode === 'ITM-00140' ? [exampleBatch] : []);
  const nextBatchNumber = useRef(1);
  const [adding, setAdding] = useState(false);
  const previewTotal = batches.reduce((total, batch) => total + batch.quantity, item.stock);

  function addBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const batch = {
      label: `New batch ${nextBatchNumber.current++}`,
      quantity: Number(fields.get('quantity')),
      purchasedOn: String(fields.get('purchasedOn')),
      expiresOn: String(fields.get('expiresOn')),
    };
    setBatches(previous => [...previous, batch]);
    setAdding(false);
  }

  return (
    <section aria-label="Stock batches" className="space-y-4 rounded-2xl border border-outline-soft bg-panel p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-bold text-content-heading">
          <Layers className="h-4 w-4 text-brand-text" aria-hidden="true" /> Stock batches
        </h3>
        <span className="rounded-full bg-panel-raised px-2.5 py-1 text-xs font-bold text-content-copy">UI preview</span>
      </div>
      <p className="text-sm text-content-hint">
        Keep each delivery’s quantity, purchase date, and expiry date together. Preview batches reset when you leave this view and never update the catalog.
      </p>
      <ul className="space-y-2">
        <BatchRow label="Existing stock" quantity={item.stock} expiresOn={item.expiryDate} />
        {batches.map(batch => (
          <BatchRow key={batch.label} {...batch}
            onRemove={() => setBatches(previous => previous.filter(row => row.label !== batch.label))} />
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-soft pt-4">
        <p role="status" className="text-sm font-bold text-content-heading">Preview total: {previewTotal} {previewTotal === 1 ? 'unit' : 'units'}</p>
        {!adding && <button type="button" onClick={() => setAdding(true)} className="vc-btn">
          <Plus className="h-4 w-4" aria-hidden="true" /> Receive stock (preview)
        </button>}
      </div>
      {adding && (
        <form aria-label="Receive stock preview" onSubmit={addBatch} className="space-y-3 rounded-xl border border-outline-soft bg-panel-subtle p-3">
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
              <input name="expiresOn" type="date" min="0001-01-01" max="9999-12-31" className="vc-input mt-1 w-full min-w-0" />
            </label>
          </div>
          <p className="text-xs text-content-hint">Leave a date blank if it isn’t recorded.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="vc-btn">Cancel</button>
            <button type="submit" className="vc-btn vc-btn-primary">Add to preview</button>
          </div>
        </form>
      )}
    </section>
  );
}
