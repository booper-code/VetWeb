import type { ClinicLetterhead, InventoryItem } from '@/types';
import { isExpiryDate, isStockedCategory, manilaStockDay } from '@/lib/stock-alert-values';

export type RestockRow = {
  itemCode: string;
  itemName: string;
  category: InventoryItem['category'];
  stock: number;
  threshold: number;
  suggestedOrder: number;
  expiryDate: string;
  flags: string[];
  buyingPrice: number;
};

const MS_PER_DAY = 86_400_000;

/**
 * Collects stocked inventory items that are out of stock, at/below reorder threshold,
 * expired, or expiring within `expiryWindowDays` (default 60 days), sorted by category
 * and urgency.
 */
export function buildRestockRows(
  inventory: InventoryItem[],
  now: Date = new Date(),
  expiryWindowDays = 60,
): RestockRow[] {
  const today = manilaStockDay(now);
  const rows: RestockRow[] = [];

  for (const item of inventory) {
    if (!isStockedCategory(item.category) || item.inventoryRetired) continue;
    const flags: string[] = [];

    if (item.stock <= 0) {
      flags.push('Out of stock');
    } else if (item.threshold > 0 && item.stock <= item.threshold) {
      flags.push('Low stock');
    }

    const expiry = isExpiryDate(item.expiryDate) ? item.expiryDate : '';
    if (expiry && item.stock > 0) {
      const days = (Date.parse(expiry) - Date.parse(today)) / MS_PER_DAY;
      if (days < 0) flags.push('Expired');
      else if (days === 0) flags.push('Expires today');
      else if (days <= 30) flags.push('Expiring <=30d');
      else if (days <= expiryWindowDays) flags.push(`Expiring <=${expiryWindowDays}d`);
    }

    if (flags.length === 0) continue;
    const targetStock = Math.max(item.threshold * 2, item.threshold > 0 ? item.threshold + 5 : 10);
    const suggestedOrder = Math.max(0, targetStock - item.stock);

    rows.push({
      itemCode: item.itemCode,
      itemName: item.itemName,
      category: item.category,
      stock: item.stock,
      threshold: item.threshold,
      suggestedOrder,
      expiryDate: expiry,
      flags,
      buyingPrice: item.buyingPrice,
    });
  }

  return rows.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category);
    if (catCmp !== 0) return catCmp;
    if (a.stock !== b.stock) return a.stock - b.stock;
    return a.itemName.localeCompare(b.itemName);
  });
}

function csvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatRestockCsv(rows: RestockRow[]): string {
  const header = ['Category', 'Item Code', 'Item Name', 'In Stock', 'Threshold', 'Suggested Order', 'Earliest Expiry', 'Status', 'Unit Cost (PHP)'];
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push([
      row.category,
      row.itemCode,
      row.itemName,
      row.stock,
      row.threshold,
      row.suggestedOrder,
      row.expiryDate,
      row.flags.join('; '),
      row.buyingPrice.toFixed(2),
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

export function downloadRestockCsv(rows: RestockRow[], clinicName: string) {
  const csv = formatRestockCsv(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = clinicName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'clinic';
  const a = document.createElement('a');
  a.href = url;
  a.download = `restock-list-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function printRestockList(rows: RestockRow[], clinicName: string, letterhead?: ClinicLetterhead) {
  const grouped = new Map<string, RestockRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.category) ?? [];
    list.push(row);
    grouped.set(row.category, list);
  }
  const dateLabel = manilaStockDay(new Date());
  const sectionsHtml = [...grouped.entries()].map(([category, list]) => `
    <h2>${escapeHtml(category)} (${list.length})</h2>
    <table>
      <thead>
        <tr>
          <th>Code</th>
          <th>Item Name</th>
          <th class="num">In Stock</th>
          <th class="num">Threshold</th>
          <th class="num">Suggested Order</th>
          <th>Expiry</th>
          <th>Alert</th>
        </tr>
      </thead>
      <tbody>
        ${list.map(row => `
          <tr>
            <td class="mono">${escapeHtml(row.itemCode)}</td>
            <td>${escapeHtml(row.itemName)}</td>
            <td class="num">${row.stock}</td>
            <td class="num">${row.threshold}</td>
            <td class="num"><strong>${row.suggestedOrder}</strong></td>
            <td>${escapeHtml(row.expiryDate || '—')}</td>
            <td>${escapeHtml(row.flags.join(', '))}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `).join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Restock & Expiry List - ${escapeHtml(clinicName || 'Clinic')}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 12px; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { margin: 0 0 2px; font-size: 18px; }
  h2 { margin: 18px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; }
  .meta { color: #475569; font-size: 11px; margin: 0; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border-bottom: 1px solid #cbd5e1; padding: 6px 6px; text-align: left; }
  th { background: #f8fafc; font-size: 11px; text-transform: uppercase; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: Consolas, monospace; font-size: 11px; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>Inventory Restock &amp; Expiry List</h1>
      <p class="meta">${escapeHtml(clinicName || 'Veterinary Clinic')}${letterhead?.address ? ` · ${escapeHtml(letterhead.address)}` : ''}</p>
    </div>
    <div style="text-align:right">
      <p class="meta"><strong>Date:</strong> ${escapeHtml(dateLabel)}</p>
      <p class="meta"><strong>Items flagged:</strong> ${rows.length}</p>
    </div>
  </header>
  ${sectionsHtml || '<p>No inventory items currently need restocking or have upcoming expiry alerts.</p>'}
</body>
</html>`;

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  if (!win) {
    frame.remove();
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  const cleanup = () => window.setTimeout(() => frame.remove(), 1500);
  win.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(() => {
    win.focus();
    win.print();
    window.setTimeout(() => frame.remove(), 60_000);
  }, 120);
}
