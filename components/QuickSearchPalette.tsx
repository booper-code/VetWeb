"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Boxes, PawPrint, Search, Settings, User, X, LayoutDashboard, Receipt, Users } from 'lucide-react';
import type { InventoryItem, PatientRecord } from '@/types';
import { formatPetAge, normalizeOwnerPhone } from '@/lib/patient-helpers';

type PaletteResult =
  | { kind: 'patient'; id: string; title: string; subtitle: string; alertCount: number; patient: PatientRecord }
  | { kind: 'inventory'; id: string; title: string; subtitle: string; item: InventoryItem }
  | { kind: 'nav'; id: string; title: string; subtitle: string; tab: string };

const NAV_COMMANDS: { tab: string; title: string; subtitle: string }[] = [
  { tab: 'dashboard', title: 'Clinic Daybook (Overview)', subtitle: 'Daily summary, collections, and stock watch' },
  { tab: 'patients', title: 'Patients & Dossiers', subtitle: 'Directory, clinical visits, labs, Rx, and billing' },
  { tab: 'inventory', title: 'Inventory & Stock', subtitle: 'Catalog, stock levels, lots, and restock export' },
  { tab: 'end-of-day-close', title: 'End-of-Day Close', subtitle: 'Daily collections and pending visit charges' },
  { tab: 'staff', title: 'Staff & Payroll', subtitle: 'Clinic roster, vet licenses, and payroll' },
  { tab: 'settings', title: 'Clinic Setup', subtitle: 'Clinic profile, letterhead, logo, CSV import, backup' },
  { tab: 'account', title: 'My Account', subtitle: 'Personal profile, vet credentials, and e-signature' },
];

export function QuickSearchPalette({
  open,
  patients,
  inventory,
  onClose,
  onSelectPatient,
  onSelectInventoryItem,
  onNavigate,
}: {
  open: boolean;
  patients: PatientRecord[];
  inventory: InventoryItem[];
  onClose: () => void;
  onSelectPatient: (patient: PatientRecord) => void;
  onSelectInventoryItem: (item: InventoryItem) => void;
  onNavigate: (tab: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  }, [open]);

  const results = useMemo<PaletteResult[]>(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const localDigits = digits.startsWith('63') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
    const normQueryPhone = normalizeOwnerPhone(q);
    const out: PaletteResult[] = [];

    // 1. Patients
    const matchedPatients = patients.filter(p => {
      if (!q) return true;
      const phoneDigits = (p.ownerContact ?? '').replace(/\D/g, '');
      const normPatientPhone = normalizeOwnerPhone(p.ownerContact);
      return (
        p.name.toLowerCase().includes(q)
        || p.id.toLowerCase().includes(q)
        || (p.ownerName ?? '').toLowerCase().includes(q)
        || (p.ownerContact ?? '').toLowerCase().includes(q)
        || (digits.length >= 4 && phoneDigits.includes(digits))
        || (localDigits.length >= 4 && phoneDigits.includes(localDigits))
        || (Boolean(normQueryPhone) && Boolean(normPatientPhone) && normPatientPhone === normQueryPhone)
        || (p.species ?? '').toLowerCase().includes(q)
        || (p.breed ?? '').toLowerCase().includes(q)
      );
    }).slice(0, q ? 8 : 4);

    for (const patient of matchedPatients) {
      const age = formatPetAge(patient.birthDate, patient.birthDateEstimated);
      const parts = [
        [patient.species, patient.breed].filter(Boolean).join(' · '),
        age,
        patient.ownerName ? `Owner: ${patient.ownerName}` : '',
        patient.ownerContact || '',
      ].filter(Boolean);
      out.push({
        kind: 'patient',
        id: `pt:${patient.id}`,
        title: patient.name,
        subtitle: parts.join(' · ') || patient.id,
        alertCount: patient.clinicalAlerts?.length ?? 0,
        patient,
      });
    }

    // 2. Inventory (prioritize exact SKU/barcode matches)
    const activeItems = inventory.filter(item => !item.inventoryRetired);
    const matchedItems = activeItems
      .filter(item => {
        if (!q) return false;
        return (
          item.itemCode.toLowerCase().includes(q)
          || item.itemName.toLowerCase().includes(q)
          || item.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aExact = a.itemCode.toLowerCase() === q ? 0 : 1;
        const bExact = b.itemCode.toLowerCase() === q ? 0 : 1;
        return aExact - bExact || a.itemName.localeCompare(b.itemName);
      })
      .slice(0, 6);

    for (const item of matchedItems) {
      const stockInfo = item.category === 'Medicine' || item.category === 'Supplies'
        ? `Stock: ${item.stock}`
        : item.category;
      out.push({
        kind: 'inventory',
        id: `inv:${item.itemCode}`,
        title: item.itemName,
        subtitle: `${item.itemCode} · ${stockInfo} · ₱${item.sellingPrice.toFixed(2)}`,
        item,
      });
    }

    // 3. Navigation shortcuts
    const matchedNav = NAV_COMMANDS.filter(cmd =>
      !q || cmd.title.toLowerCase().includes(q) || cmd.subtitle.toLowerCase().includes(q),
    ).slice(0, q ? 4 : 5);
    for (const cmd of matchedNav) {
      out.push({
        kind: 'nav',
        id: `nav:${cmd.tab}`,
        title: cmd.title,
        subtitle: cmd.subtitle,
        tab: cmd.tab,
      });
    }

    return out;
  }, [query, patients, inventory]);

  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : 0;

  const activate = (entry: PaletteResult) => {
    setQuery('');
    setActiveIndex(0);
    onClose();
    if (entry.kind === 'patient') onSelectPatient(entry.patient);
    else if (entry.kind === 'inventory') onSelectInventoryItem(entry.item);
    else onNavigate(entry.tab);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(prev => (results.length ? (prev + 1) % results.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(prev => (results.length ? (prev - 1 + results.length) % results.length : 0));
    } else if (event.key === 'Enter' && results[clampedIndex]) {
      event.preventDefault();
      activate(results[clampedIndex]);
    }
  };

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-label="Quick global search"
      onCancel={event => {
        event.preventDefault();
        setQuery('');
        onClose();
      }}
      onClick={event => {
        if (event.target === dialogRef.current) {
          setQuery('');
          onClose();
        }
      }}
      className="daybook-dialog fixed inset-0 m-auto mt-16 w-[calc(100%-2rem)] max-w-xl overflow-hidden p-0 text-content-heading shadow-2xl"
    >
      <div className="flex flex-col bg-panel">
        <div className="flex items-center gap-2 border-b border-hairline px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={handleKeyDown}
            placeholder="Jump to pet, owner phone, SKU / barcode, or page..."
            aria-label="Search patients, inventory SKUs, or sections"
            className="w-full bg-transparent py-1.5 text-sm font-medium text-content-heading outline-none placeholder:text-content-faint"
          />
          <kbd className="hidden rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] font-bold text-content-faint sm:inline">
            ESC
          </kbd>
          <button
            type="button"
            onClick={() => { setQuery(''); onClose(); }}
            aria-label="Close quick search"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-content-hint hover:bg-panel-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="max-h-80 overflow-y-auto p-2" role="listbox" aria-label="Quick search results">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-content-faint">
              No matching patients, SKUs, or screens.
            </li>
          ) : (
            results.map((entry, idx) => {
              const isSelected = idx === clampedIndex;
              return (
                <li key={entry.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => activate(entry)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                      isSelected ? 'bg-brand-wash text-content-heading' : 'hover:bg-panel-subtle'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {entry.kind === 'patient' && <PawPrint className="h-4 w-4 shrink-0 text-brand-text" aria-hidden="true" />}
                      {entry.kind === 'inventory' && <Boxes className="h-4 w-4 shrink-0 text-info-text" aria-hidden="true" />}
                      {entry.kind === 'nav' && (
                        entry.tab === 'dashboard' ? <LayoutDashboard className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
                          : entry.tab === 'end-of-day-close' ? <Receipt className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
                          : entry.tab === 'staff' ? <Users className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
                          : entry.tab === 'account' ? <User className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
                          : <Settings className="h-4 w-4 shrink-0 text-content-hint" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-content-heading">{entry.title}</span>
                          {entry.kind === 'patient' && entry.alertCount > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded bg-danger-wash px-1.5 py-0.5 text-[10px] font-bold text-danger-text"
                              title={`${entry.alertCount} clinical alert${entry.alertCount === 1 ? '' : 's'}`}
                            >
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Alert
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-content-secondary">{entry.subtitle}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded border border-hairline px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-content-faint">
                      {entry.kind === 'patient' ? 'Pet' : entry.kind === 'inventory' ? 'SKU' : 'Go'}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-canvas px-3.5 py-2 text-[11px] text-content-faint">
          <span>Tip: Press <kbd className="font-mono font-bold">Ctrl+K</kbd> or <kbd className="font-mono font-bold">/</kbd> anywhere · Scan a barcode/SKU directly</span>
          <span>↑↓ Navigate · ↵ Open</span>
        </div>
      </div>
    </dialog>
  );
}
