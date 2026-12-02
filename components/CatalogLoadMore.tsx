'use client';

import type { PageStatus } from '@/lib/useClinicPages';

/**
 * Catalog pickers only see the inventory pages currently loaded. Keep the
 * draft's selections in the owning form and append the next page here.
 */
export function CatalogLoadMore({ status, onLoad, label = 'Load more catalog items' }: {
  status?: PageStatus;
  onLoad?: () => void;
  label?: string;
}) {
  if (!status || (!status.hasMore && !status.error)) return null;
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className="vc-btn vc-btn-sm" disabled={status.busy} onClick={onLoad}>
      {status.busy ? 'Loading catalog…' : status.error ? 'Retry catalog loading' : label}
    </button>
    {status.error && <p role="alert" className="text-xs text-danger-text">{status.error}</p>}
  </div>;
}
