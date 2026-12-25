"use client";

import React, { useLayoutEffect, useRef, useState } from 'react';
import { Sparkles, FileSpreadsheet, Database, Moon, FileText, Building2, CheckCircle2, Download, Loader2, Upload, Trash2 } from 'lucide-react';
import type { ClinicLetterhead, ClinicRole, InventoryItem } from '@/types';
import { AIProviderSettings } from '@/components/AIProviderSettings';
import { ThemeSelector } from '@/components/ThemeSelector';
import { inventoryValidationError } from '@/lib/record-validation';
import { ClinicalConflictError } from '@/lib/clinical-mutations';
import { exportClinicBackup } from '@/lib/backup';
import { processClinicLogoFile } from '@/lib/clinic-logo';

export type InventoryImportStatus = { fileName: string; message: string | null };

type ImportRow = { line: number; item: InventoryItem; validationError: string | null };
type ImportPreview = {
  rows: ImportRow[];
  duplicates: number[];
  skipped: number[];
};

export const SystemSettingsView = ({
  clinicId = null,
  clinicName = '',
  role = null,
  onRenameClinic,
  inventory, 
  onAddInventoryItem,
  importStatus,
  beginImport,
  canImport,
  aiEnabled,
  canManageAI,
  showAISettings = true,
  isDemo,
  onSetAIEnabled,
  clinicLetterhead,
  onSaveClinicLetterhead,
  triggerToast 
}: { 
  clinicId?: string | null;
  clinicName?: string;
  role?: ClinicRole | null;
  onRenameClinic?: (name: string) => Promise<void>;
  inventory: InventoryItem[]; 
  onAddInventoryItem: (item: InventoryItem, csv: { batchId?: string }) => Promise<void>;
  importStatus?: InventoryImportStatus;
  beginImport: (fileName: string) => ((message: string) => void) | null;
  canImport: boolean;
  aiEnabled: boolean;
  canManageAI: boolean;
  showAISettings?: boolean;
  isDemo: boolean;
  onSetAIEnabled: (enabled: boolean) => Promise<void>;
  clinicLetterhead?: ClinicLetterhead;
  onSaveClinicLetterhead?: (letterhead: ClinicLetterhead) => Promise<void>;
  triggerToast: (msg: string) => void; 
}) => {
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [isSavingName, setIsSavingName] = useState(false);
  const [nameError, setNameError] = useState('');
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const draftName = nameDraft ?? clinicName;
  const canManageClinic = !isDemo && role !== null && Boolean(clinicId);
  const hasNameChange = draftName.trim() !== clinicName && draftName.trim().length > 0;

  const handleSaveName = async () => {
    if (!onRenameClinic) return;
    const nextName = draftName.trim();
    if (!nextName) {
      setNameError('Clinic name cannot be empty.');
      return;
    }

    setIsSavingName(true);
    setNameError('');
    try {
      await onRenameClinic(nextName);
      setNameDraft(null);
      triggerToast('Clinic name updated.');
    } catch (error) {
      console.error('[Settings] Failed to rename clinic:', error);
      setNameError(error instanceof Error ? error.message : 'Could not save the clinic name.');
    } finally {
      setIsSavingName(false);
    }
  };

  const handleBackup = async () => {
    if (!clinicId) return;
    setIsExportingBackup(true);
    try {
      const result = await exportClinicBackup({ clinicId, clinicName, role });
      triggerToast(`JSON export downloaded: ${result.documentCount} documents across ${result.collectionCount} record collections.`);
    } catch (error) {
      console.error('[Settings] Backup failed:', error);
      triggerToast(error instanceof Error && error.message.startsWith('Export stopped:') ? error.message
        : 'Could not export clinic records. Check your connection and clinic access, then try again.');
    } finally {
      setIsExportingBackup(false);
    }
  };

  const [isSavingToggle, setIsSavingToggle] = useState(false);
  const [toggleError, setToggleError] = useState('');
  const [letterheadDraft, setLetterheadDraft] = useState<ClinicLetterhead>(() => clinicLetterhead ?? { address: '', phone: '', email: '' });
  const [letterheadEdited, setLetterheadEdited] = useState(false);
  const [isSavingLetterhead, setIsSavingLetterhead] = useState(false);
  const [letterheadError, setLetterheadError] = useState('');
  const displayedLetterhead = letterheadEdited ? letterheadDraft : (clinicLetterhead ?? letterheadDraft);
  const [isReading, setIsReading] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [csvName, setCsvName] = useState('');
  const [importResult, setImportResult] = useState('');
  const isWriting = importStatus?.message === null;
  const importBusy = useRef(false);
  const importAccess = useRef<symbol | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const result = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    importAccess.current = canImport ? Symbol() : null;
    return () => { importAccess.current = null; };
  }, [canImport]);
  useLayoutEffect(() => { if (preview) reviewHeading.current?.focus(); }, [preview]);
  if (!canImport && preview) {
    setPreview(null);
    setCsvName('');
  }
  const invalidIndex = preview?.rows.findIndex(row => row.validationError) ?? -1;
  const firstInvalid = invalidIndex === -1 ? undefined : preview?.rows[invalidIndex];
  const readyCount = invalidIndex === -1 ? preview?.rows.length ?? 0 : invalidIndex;

  const parseCSVLine = (line: string) => {
    const result: string[] = [];
    let current = '';
    let insideQuotes = false;
    let closedQuote = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const nextChar = line[i + 1];

      if (char === '"' && insideQuotes && nextChar === '"') {
        current += '"';
        i++;
      } else if (char === '"') {
        if (insideQuotes) {
          insideQuotes = false;
          closedQuote = true;
        } else {
          if (closedQuote || current.trim()) return null;
          insideQuotes = true;
        }
      } else if (char === ',' && !insideQuotes) {
        result.push(current.trim());
        current = '';
        closedQuote = false;
      } else if (closedQuote) {
        if (char.trim()) return null;
      } else {
        current += char;
      }
    }

    if (insideQuotes) return null;
    result.push(current.trim());
    return result;
  };

  const normalizeCategory = (value: string): InventoryItem['category'] => {
    const cleaned = value.toLowerCase().trim();

    if (cleaned.includes('supply') || cleaned.includes('supplies')) return 'Supplies';
    if (cleaned.includes('service') || cleaned.includes('procedure')) return 'Service';
    if (cleaned.includes('groom')) return 'Grooming';

    return 'Medicine';
  };

  const handleCSVFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    const access = importAccess.current;
    if (!file || !access || isWriting || importBusy.current) return;
    setPreview(null);
    setCsvName(file.name);
    if (file.size > 2 * 1024 * 1024) {
      setImportResult('CSV files must be at most 2 MB. Nothing was imported.');
      return;
    }

    setImportResult('');
    importBusy.current = true;
    setIsReading(true);
    try {
      const text = await file.text();
      if (importAccess.current !== access) return;
      const rows = text
        .split(/\r?\n/)
        .map((row, index) => ({ text: row.trim(), line: index + 1 }))
        .filter(row => row.text);

      if (rows.length < 2) {
        setImportResult('CSV import failed. File has no data rows.');
        return;
      }

      const headerValues = parseCSVLine(rows[0].text);
      if (!headerValues) {
        setImportResult(`CSV row ${rows[0].line}: invalid field quoting. Nothing was imported.`);
        return;
      }
      const headers = headerValues.map(header => header.toLowerCase().replace(/\s+/g, '').trim());

      const getValue = (values: string[], possibleHeaders: string[]) => {
        for (const header of possibleHeaders) {
          const index = headers.indexOf(header);
          if (index !== -1) return values[index] || '';
        }
        return '';
      };

      const existingCodes = new Set(inventory.map(item => item.itemCode));
      const importedItems: ImportRow[] = [];
      const duplicates: number[] = [];
      const skipped: number[] = [];

      if (rows.length > 501) {
        setImportResult('Import at most 500 inventory rows at a time. Nothing was imported.');
        return;
      }
      for (const row of rows.slice(1)) {
        const values = parseCSVLine(row.text);
        if (!values) {
          setImportResult(`CSV row ${row.line}: invalid field quoting. Nothing was imported.`);
          return;
        }

        const itemName = getValue(values, ['itemname', 'name', 'description']);
        if (!itemName) {
          skipped.push(row.line);
          continue;
        }

        const category = normalizeCategory(getValue(values, ['category', 'type', 'classification']));
        const isService = category === 'Service' || category === 'Grooming';
        const rawStock = getValue(values, ['stock', 'quantity', 'qty']);
        const stock = isService ? 999 : Number(rawStock);
        if (!isService && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(rawStock) || !Number.isFinite(stock))) {
          setImportResult(`CSV row ${row.line}: stock must be a non-negative number. Nothing was imported.`);
          return;
        }

        const rawCode = getValue(values, ['itemcode', 'code', 'sku']);
        const prefix = isService ? 'SRV' : 'ITM';
        const itemCode = rawCode || `${prefix}-CSV-${crypto.randomUUID()}`;

        if (existingCodes.has(itemCode)) {
          duplicates.push(row.line);
          continue;
        }
        existingCodes.add(itemCode);

        const buyingPrice = isService ? 0 : Number(getValue(values, ['buyingprice', 'buying', 'cost'])) || 0;
        const sellingPrice = Number(getValue(values, ['sellingprice', 'selling', 'price', 'servicefee', 'fee'])) || 0;
        const threshold = isService ? 0 : Number(getValue(values, ['threshold', 'alertthreshold', 'lowstockalert'])) || 0;
        const item = { itemCode, itemName, category, stock, buyingPrice, sellingPrice, threshold };
        importedItems.push({ line: row.line, item, validationError: inventoryValidationError(item) });
      }

      if (importedItems.length === 0) setImportResult('No new valid inventory items found in CSV.');
      setPreview({ rows: importedItems, duplicates, skipped });
    } catch {
      if (importAccess.current === access) setImportResult('CSV file could not be read. Nothing was imported.');
    } finally {
      importBusy.current = false;
      setIsReading(false);
    }
  };

  const confirmImport = async () => {
    const access = importAccess.current;
    if (!preview || readyCount === 0 || !access || isWriting || importBusy.current) return;
    const { rows } = preview;
    const loadedCodes = new Set(inventory.map(item => item.itemCode));
    if (rows.slice(0, readyCount).some(({ item }) => loadedCodes.has(item.itemCode))) {
      setPreview(null);
      setImportResult('The loaded catalog changed. Choose the CSV again to review duplicates. Nothing was imported.');
      fileInput.current?.focus();
      return;
    }

    const finishImport = beginImport(csvName);
    if (!finishImport) return;
    importBusy.current = true;
    setPreview(null);
    setCsvName('');
    setImportResult('');
    result.current?.focus();
    let savedCount = 0;
    let attempted: ImportRow | undefined;
    let rejected: { row: ImportRow; reason: string } | undefined;
    try {
      const batchId = process.env.NEXT_PUBLIC_CSV_IMPORT_RECEIPTS === '1' && !isDemo ? crypto.randomUUID() : undefined;
      for (const row of rows) {
        if (importAccess.current !== access) break;
        if (row.validationError) {
          rejected = { row, reason: row.validationError };
          break;
        }
        attempted = row;
        await onAddInventoryItem(row.item, { batchId });
        savedCount += 1;
        attempted = undefined;
      }
    } catch (error) {
      console.error('CSV import stopped:', error);
      if (attempted && error instanceof ClinicalConflictError) {
        rejected = { row: attempted, reason: 'The SKU already exists or is reserved by a deleted item. Use an unused SKU.' };
        attempted = undefined;
      } else if (attempted && error instanceof Error && 'code' in error && error.code === 'permission-denied') {
        rejected = { row: attempted, reason: 'The clinic denied permission to save this item.' };
        attempted = undefined;
      }
    } finally {
      if (savedCount === rows.length) {
        finishImport(`Imported ${savedCount} inventory item/s from CSV.`);
      } else {
        const describe = ({ line, item }: ImportRow) => `row ${line} (${item.itemCode})`;
        const outcome = attempted
          ? `Outcome unconfirmed for ${describe(attempted)}. Check that code in the catalog before importing this row again.`
          : rejected
            ? `Rejected before save: ${describe(rejected.row)}. ${rejected.reason}`
            : 'Import could not continue. No further writes were started.';
        const unattempted = rows.slice(savedCount + (attempted || rejected ? 1 : 0));
        finishImport(`Import stopped. Confirmed saved: ${savedCount}. ${outcome} Not attempted: ${unattempted.length}${unattempted.length ? ` (CSV lines ${unattempted.map(({ line }) => line).join(', ')})` : ''}.`);
      }
      importBusy.current = false;
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="vc-page-heading">
        <div>
          <p className="vc-kicker">Administration / clinic</p>
          <h1>Clinic setup</h1>
          <p>Manage clinic profile, letterhead, records export, inventory CSV imports, and workspace appearance.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* CLINIC PROFILE */}
        {onRenameClinic && <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-brand-text" aria-hidden="true" />
              <h2>Clinic profile</h2>
            </div>
          </div>
          <p className="vc-note">
            {canManageClinic
              ? 'The clinic name appears on the sidebar, invitations, printed documents, and exported records.'
              : 'Clinic access is required to rename this clinic.'}
          </p>

          <div className="space-y-2">
            <label htmlFor="clinicName" className="vc-label">
              Clinic Name
              <input
                id="clinicName"
                type="text"
                maxLength={100}
                value={draftName}
                disabled={!canManageClinic || isSavingName}
                onChange={event => setNameDraft(event.target.value)}
                placeholder="e.g. Biñan Animal Clinic"
                className="vc-input font-bold disabled:cursor-not-allowed"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-content-faint">
                Your access · <span className="text-brand-text-strong">{isDemo ? 'demo' : role || 'unknown'}</span>
              </span>
              {clinicId && (
                <span className="max-w-full truncate font-mono text-[10px] text-content-faint" title={clinicId}>
                  {clinicId}
                </span>
              )}
            </div>

            {nameError && (
              <p role="alert" className="rounded-[11px] border border-danger-stroke bg-danger-wash px-3 py-2 text-xs font-bold text-danger-text">
                {nameError}
              </p>
            )}
          </div>

          {canManageClinic ? (
            <button
              type="button"
              onClick={handleSaveName}
              disabled={isSavingName || !hasNameChange}
              className="vc-btn vc-btn-primary w-full"
            >
              {isSavingName ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              Save Clinic Name
            </button>
          ) : (
            <p className="vc-note text-center">
              {isDemo ? 'Demo workspace — changes are not saved.' : 'Clinic access is required to rename this clinic.'}
            </p>
          )}
        </section>}

        {/* AI PROVIDER CONFIGURATION */}
        {showAISettings && <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-brand-mark" aria-hidden="true" />
              <h2>AI provider connection</h2>
            </div>
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4 rounded-[11px] border border-line bg-canvas p-3">
              <div>
                <label htmlFor="aiEnabled" className="text-sm font-bold text-content-heading">Enable AI features</label>
                <p className="text-xs text-content-hint">
                   {isDemo ? 'Applies to this offline demo session.' : 'This setting applies to everyone in this clinic.'}
                  {' '}Turning it off hides AI features without deleting saved summaries or provider settings.
                </p>
              </div>
              <input
                id="aiEnabled"
                type="checkbox"
                role="switch"
                checked={aiEnabled}
                disabled={!canManageAI || isSavingToggle}
                onChange={async event => {
                  setIsSavingToggle(true);
                  setToggleError('');
                  try {
                    await onSetAIEnabled(event.target.checked);
                  } catch (error) {
                    console.error('[Settings] Could not update AI setting:', error);
                    setToggleError('Could not update the AI setting. Check your connection and that the latest Firestore rules are published.');
                  } finally {
                    setIsSavingToggle(false);
                  }
                }}
                className="h-5 w-5 accent-teal-600 disabled:opacity-50"
              />
            </div>
            {toggleError && <p role="alert" className="text-xs font-bold text-danger-text">{toggleError}</p>}
            {aiEnabled && <>
              <p className="text-xs font-bold text-warning-text">Lab extraction and summaries are currently demonstrations with example data, not real AI analysis. Do not use them for clinical decisions.</p>
              {isDemo
                ? <p className="vc-note">Provider connections are unavailable in the offline demo.</p>
                : <AIProviderSettings triggerToast={triggerToast} />}
            </>}
          </div>
        </section>}

        {/* Inventory CSV ingestion block */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-success-icon" aria-hidden="true" />
              <h2>Import inventory CSV</h2>
            </div>
          </div>
          <p className="vc-note">
            Import medicines, supplies, services, and grooming items from a CSV file. Give medicines and supplies an explicit stock quantity (use 0 for none).
          </p>
          <input
            ref={fileInput}
            type="file"
            id="inventoryCsvUpload"
            accept=".csv,text/csv"
            disabled={!canImport || isReading || isWriting}
            aria-describedby="inventory-csv-result"
            className="peer sr-only"
            onChange={handleCSVFileImport}
          />

          <label
            htmlFor="inventoryCsvUpload"
            className="vc-btn vc-btn-primary w-full cursor-pointer peer-disabled:cursor-not-allowed peer-disabled:opacity-60 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-text"
          >
            <Database className="h-4 w-4" aria-hidden="true" />
            Choose inventory CSV
          </label>
          {!canImport && <p className="vc-note">Inventory import requires an online clinic session. Reconnect and choose the file again to review it.</p>}
          {!preview && csvName && <p className="break-words text-sm font-semibold">{csvName}</p>}
          <p ref={result} tabIndex={-1} id="inventory-csv-result" role="status" aria-label="Inventory CSV import result" className="break-words text-sm font-medium text-content-secondary">
            {isReading ? 'Reading CSV…' : importResult}
            {importStatus && <span className="block">
              <strong>{importStatus.fileName}: </strong>
              <span>{importStatus.message ?? 'Importing CSV…'}</span>
            </span>}
          </p>
          {preview && <section aria-labelledby="inventory-csv-review" className="min-w-0 space-y-3 rounded-[11px] border border-line bg-canvas p-3">
            <div className="vc-section-head">
              <h4 ref={reviewHeading} tabIndex={-1} id="inventory-csv-review" className="font-bold text-content-heading">Review inventory CSV</h4>
              <span className="vc-badge vc-badge-blue">{readyCount} ready</span>
            </div>
            <p className="break-words font-semibold">{csvName}</p>
            <p>{readyCount} new ready to import · {preview.duplicates.length} duplicate · {preview.skipped.length} skipped</p>
            <p className="vc-note">Duplicate codes were checked against this file and loaded catalog items only. Items save one at a time.</p>
            {firstInvalid && <p className="break-words text-sm text-danger-text">
              CSV row {firstInvalid.line}: {firstInvalid.validationError} Import stops before this row. Correct the CSV to include this and later rows.
            </p>}
            {preview.duplicates.length > 0 && <p className="vc-note break-words">Duplicate codes on CSV lines: {preview.duplicates.join(', ')}.</p>}
            {preview.skipped.length > 0 && <p className="vc-note break-words">Missing item names on CSV lines: {preview.skipped.join(', ')}.</p>}
            {readyCount > 0 && <details>
              <summary className="cursor-pointer font-medium">See new items</summary>
              <ul className="mt-1 max-h-48 overflow-auto text-sm">
                {preview.rows.slice(0, readyCount).map(({ line, item }) => <li key={line} className="break-words border-b border-hairline py-1">
                  Row {line}: {item.itemName} ({item.itemCode}) · {item.category}
                  {item.category === 'Medicine' || item.category === 'Supplies' ? ` · ${item.stock} in stock` : ''}
                </li>)}
              </ul>
            </details>}
            <div className="flex flex-wrap gap-2">
              {readyCount > 0 && <button type="button" className="vc-btn vc-btn-primary" onClick={confirmImport}>Import {readyCount} {readyCount === 1 ? 'item' : 'items'}</button>}
              <button type="button" className="vc-btn" onClick={() => {
                setPreview(null);
                setImportResult('Import cancelled. Nothing was imported.');
                fileInput.current?.focus();
              }}>Cancel</button>
            </div>
          </section>}
        </section>

        {/* Clinic letterhead for prescriptions and billing statements */}
        {onSaveClinicLetterhead && <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-brand-mark" aria-hidden="true" />
              <h2>Clinic letterhead &amp; logo</h2>
            </div>
          </div>
          <p className="vc-note">
            Shown at the top of printed and exported prescriptions, discharge summaries, and billing statements.
          </p>
          <form
            className="space-y-3"
            onSubmit={async event => {
              event.preventDefault();
              if (!canImport || isSavingLetterhead) return;
              setIsSavingLetterhead(true);
              setLetterheadError('');
              try {
                await onSaveClinicLetterhead(displayedLetterhead);
                setLetterheadEdited(false);
                triggerToast('Clinic letterhead saved.');
              } catch (saveError) {
                console.error('[Settings] Could not save clinic letterhead:', saveError);
                setLetterheadError(saveError instanceof Error ? saveError.message : 'Could not save the clinic letterhead.');
              } finally {
                setIsSavingLetterhead(false);
              }
            }}
          >
            {/* Clinic logo upload */}
            <div className="space-y-2 rounded-[11px] border border-line bg-canvas p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-content-heading">Clinic Logo (optional)</span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    id="clinicLogoUpload"
                    accept="image/png,image/webp,image/jpeg,image/*"
                    disabled={!canImport || isSavingLetterhead}
                    className="sr-only"
                    onChange={async event => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (!file) return;
                      setLetterheadError('');
                      try {
                        const logoDataUrl = await processClinicLogoFile(file);
                        setLetterheadEdited(true);
                        setLetterheadDraft({ ...displayedLetterhead, logoDataUrl });
                      } catch (logoErr) {
                        setLetterheadError(logoErr instanceof Error ? logoErr.message : 'Could not process clinic logo.');
                      }
                    }}
                  />
                  <label htmlFor="clinicLogoUpload" className="vc-btn cursor-pointer text-xs">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    {displayedLetterhead.logoDataUrl ? 'Change logo' : 'Upload logo'}
                  </label>
                  {displayedLetterhead.logoDataUrl && (
                    <button
                      type="button"
                      disabled={!canImport || isSavingLetterhead}
                      onClick={() => {
                        setLetterheadEdited(true);
                        setLetterheadDraft({ ...displayedLetterhead, logoDataUrl: '' });
                      }}
                      className="vc-btn text-xs text-danger-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
              {displayedLetterhead.logoDataUrl ? (
                <div className="flex items-center gap-3 rounded-[9px] border border-hairline bg-white p-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={displayedLetterhead.logoDataUrl}
                    alt="Clinic logo preview"
                    className="max-h-14 max-w-[120px] object-contain"
                  />
                  <span className="text-xs text-slate-600">Replaces the default emblem on printed and PDF documents once saved.</span>
                </div>
              ) : (
                <p className="text-xs text-content-faint">No custom logo uploaded — printed documents use the default clinic emblem.</p>
              )}
            </div>
            <label className="vc-label">
              Clinic address
              <input
                type="text"
                maxLength={200}
                disabled={!canImport || isSavingLetterhead}
                value={displayedLetterhead.address}
                onChange={event => {
                  setLetterheadEdited(true);
                  setLetterheadDraft({ ...displayedLetterhead, address: event.target.value });
                }}
                placeholder="e.g. Macaria Ave, Pacita Complex 3B"
                className="vc-input"
              />
            </label>
            <label className="vc-label">
              Contact number(s)
              <input
                type="text"
                maxLength={120}
                disabled={!canImport || isSavingLetterhead}
                value={displayedLetterhead.phone}
                onChange={event => {
                  setLetterheadEdited(true);
                  setLetterheadDraft({ ...displayedLetterhead, phone: event.target.value });
                }}
                placeholder="e.g. 09152425619 and 09338742479"
                className="vc-input"
              />
            </label>
            <label className="vc-label">
              Clinic email
              <input
                type="email"
                maxLength={120}
                disabled={!canImport || isSavingLetterhead}
                value={displayedLetterhead.email}
                onChange={event => {
                  setLetterheadEdited(true);
                  setLetterheadDraft({ ...displayedLetterhead, email: event.target.value });
                }}
                placeholder="e.g. clinic@example.com"
                className="vc-input"
              />
            </label>
            {letterheadError && <p role="alert" className="text-xs font-bold text-danger-text">{letterheadError}</p>}
            <button type="submit" disabled={!canImport || isSavingLetterhead} className="vc-btn vc-btn-primary">
              {isSavingLetterhead ? 'Saving…' : 'Save letterhead'}
            </button>
          </form>
        </section>}

        {/* Appearance */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <Moon className="h-5 w-5 text-brand-mark" aria-hidden="true" />
              <h2>Appearance</h2>
            </div>
          </div>
          <p className="vc-note">
            Choose how the workspace looks on this device. System follows your device setting.
          </p>
          <ThemeSelector />
        </section>

      </div>

      {/* CLINIC BACKUP */}
      {canManageClinic && (
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <h2>Clinic records export</h2>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Database className="mt-0.5 h-5 w-5 shrink-0 text-brand-text" aria-hidden="true" />
              <p className="text-sm text-content-secondary">
                Download selected clinic records as an unencrypted JSON file. Pay rates and payroll records are
                included only in an Owner export. Run it online when clinic edits are paused, and move the file to
                restricted, encrypted storage. This is not a full backup: image files, sign-in accounts, and some
                Firestore data are not included. There is no in-app restore.
              </p>
            </div>
            <button
              type="button"
              onClick={handleBackup}
              disabled={isExportingBackup}
              className="vc-btn shrink-0"
            >
              {isExportingBackup ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              Download records JSON
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
