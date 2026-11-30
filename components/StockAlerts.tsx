"use client";

import { useLayoutEffect, useRef, useState } from 'react';
import type { InventoryItem } from '@/types';
import { manilaStockDay, stockAlertFor, type StockAlert } from '@/lib/stock-alert-values';
import { useClinicScan, type ClinicScanPage } from '@/lib/useClinicScan';
import { dispensableStock, type InventoryLot } from '@/lib/inventory-lots';

const reasonLabels: Record<StockAlert['reasons'][number], string> = {
  reorder: 'Reorder',
  expired: 'Expired',
  'expires-today': 'Expires today',
  'expiring-soon': 'Expiring soon',
};

function LotExpiryDetails({ today, load }: { today: string; load: () => Promise<InventoryLot[]> }) {
  const [details, setDetails] = useState<InventoryLot[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function show() {
    setBusy(true);
    setError(false);
    try { setDetails(await load()); } catch { setError(true); }
    finally { setBusy(false); }
  }
  const limit = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
  const rows = details?.flatMap(lot => {
    const date = lot.expiry.kind === 'dated' ? lot.expiry.date : lot.legacyExpiry;
    return lot.remaining > 0 && date && date <= limit ? [{ id: lot.id, quantity: lot.remaining, date, legacy: !!lot.legacyExpiry }] : [];
  });
  return <div className="basis-full text-xs text-muted">
    <button type="button" className="vc-btn vc-btn-sm" disabled={busy} onClick={() => void show()}>
      {busy ? 'Loading lots…' : details ? 'Refresh affected lots' : 'Show affected lots'}
    </button>
    {error && <p role="alert">Could not read the affected lots. Try again.</p>}
    {rows?.length ? <ul>{rows.map(row => <li key={row.id}>
      {row.quantity} {row.quantity === 1 ? 'unit' : 'units'} · {row.legacy ? 'Existing stock warning' : 'Expiry'} {row.date}
    </li>)}</ul> : details && <p>No lots currently match this expiry window.</p>}
  </div>;
}

export function StockAlerts({ online, isCurrent, load, loadLots, trackLegacy = false, openOnEntry = false }: {
  online: boolean;
  isCurrent: () => boolean;
  load: (after: string | null) => Promise<ClinicScanPage<InventoryItem, string>>;
  loadLots?: (itemCode: string) => Promise<InventoryLot[]>;
  trackLegacy?: boolean;
  openOnEntry?: boolean;
}) {
  const [expanded, setExpanded] = useState(openOnEntry);
  const checkAction = useRef<HTMLButtonElement>(null);
  const toggleAction = useRef<HTMLButtonElement>(null);
  const [day, setDay] = useState<string | null>(null);
  const canRead = () => online && isCurrent();
  const { state, start, next } = useClinicScan({
    async load(after: string | null, today: string) {
      const page = await load(after);
      const rows: { item: InventoryItem; dispensable?: number }[] = [];
      for (let index = 0; index < page.rows.length && canRead(); index += 8) {
        rows.push(...await Promise.all(page.rows.slice(index, index + 8).map(async item => {
          if (!item.inventoryRetired && item.inventoryLotVersion === 1 && loadLots && (item.threshold > 0 || stockAlertFor(item, today))) {
            return { item, dispensable: dispensableStock(await loadLots(item.itemCode), today) };
          }
          if (trackLegacy && item.inventoryLotVersion !== 1 && item.expiryDate && item.expiryDate < today) {
            return { item, dispensable: 0 };
          }
          return { item };
        })));
      }
      return { rows, next: page.next };
    },
    select: ({ item, dispensable }, today) => stockAlertFor(item, today, dispensable),
    identify: item => item.itemCode, isCurrent: canRead,
  });
  useLayoutEffect(() => {
    if (openOnEntry) (checkAction.current ?? toggleAction.current)?.focus();
  }, [openOnEntry]);

  function refresh() {
    if (!canRead()) return;
    const today = manilaStockDay(new Date());
    setDay(today);
    start(today);
  }

  return (
    <section aria-label="Stock alerts" data-workspace-entry
      className={expanded ? 'space-y-3 rounded-[14px] border border-line bg-panel px-3 py-2' : undefined}>
      <button ref={toggleAction} type="button" className="vc-btn vc-btn-sm" aria-expanded={expanded}
        aria-controls="stock-alert-controls" onClick={() => setExpanded(value => !value)}>Stock alerts</button>
      <div id="stock-alert-controls" hidden={!expanded} className="space-y-3 pb-2">
      <p className="text-sm text-muted">
        Check the clinic catalog for items to reorder or expiring within 30 days. Stock without a recorded expiry date cannot be checked for expiry.
      </p>
      {!online ? <p role="status" className="text-sm text-muted">Offline: connect to check clinic-wide stock alerts.</p> : <>
        {state.phase !== 'idle' && <p role="status" className="text-sm text-muted">
          {state.checked} {state.checked === 1 ? 'item' : 'items'} checked as of {day} Manila.{' '}
          {state.phase === 'loading' && 'Checking stock…'}
          {state.phase === 'partial' && 'Partial results. More catalog items may remain.'}
          {state.phase === 'error' && 'Scan stopped before completion. Retry to continue.'}
          {state.phase === 'complete' && (state.matches.length ? 'Scan complete. Refresh after stock or expiry changes.' : 'No stock alerts found.')}
        </p>}
        {state.matches.length > 0 && <ul aria-label="Alerted inventory items" className="max-h-80 space-y-1 overflow-y-auto">
          {state.matches.map(item => <li key={item.itemCode} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
            <div className="min-w-0 break-words">
              <p className="font-semibold text-ink">{item.itemName}</p>
               <p className="text-xs text-muted">{item.itemCode} · {item.stock} on hand
                 {item.dispensable !== undefined ? ` · ${item.dispensable} dispensable` : ''}
                 {item.threshold > 0 ? ` · threshold ${item.threshold}` : ''}
                {item.expiryDate ? ` · expiry ${item.expiryDate}` : ''}</p>
            </div>
            <div className="flex flex-wrap gap-1">
              {item.reasons.map(reason => <span key={reason} className={`vc-badge ${reason === 'expired' || reason === 'reorder' ? 'vc-badge-red' : 'vc-badge-amber'}`}>
                {reasonLabels[reason]}
              </span>)}
            </div>
            {item.inventoryLotVersion === 1 && item.expiryDate && item.reasons.some(reason => reason !== 'reorder') && day && loadLots &&
              <LotExpiryDetails key={day} today={day} load={() => loadLots(item.itemCode)} />}
          </li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          {state.phase === 'idle' && <button ref={checkAction} type="button" className="vc-btn vc-btn-primary" onClick={refresh}>Check stock alerts</button>}
          {state.phase === 'partial' && <button type="button" className="vc-btn vc-btn-primary" onClick={next}>Continue scan</button>}
          {state.phase === 'error' && <button type="button" className="vc-btn vc-btn-primary" onClick={next}>Retry scan</button>}
          {state.phase !== 'idle' && state.phase !== 'loading' && <button type="button" className="vc-btn" onClick={refresh}>Refresh alerts</button>}
        </div>
      </>}
      </div>
    </section>
  );
}
