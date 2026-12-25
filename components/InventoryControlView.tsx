"use client";

import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { Package, AlertCircle, TrendingUp, PlusCircle, X, Trash2, Download, Loader2, Printer, FileSpreadsheet } from 'lucide-react';
import type { ClinicLetterhead, InventoryItem } from '@/types';
import { exportInventoryPdf } from '@/lib/pdf';
import { buildRestockRows, downloadRestockCsv, printRestockList } from '@/lib/restock-export';
import { isStockedCategory } from '@/lib/stock-alert-values';
import { InventoryBatchPreview, type LiveInventoryLots } from '@/components/InventoryBatchPreview';
import { OfflineBannerMessage } from '@/components/OfflineStatus';
import { inventoryInputError, inventoryValidationError, parseInventoryInput, type InventoryNumberKind } from '@/lib/record-validation';
import { useUnsavedDraftGuard } from '@/lib/useUnsavedDraft';

type EditNumberField = 'stock' | 'buyingPrice' | 'sellingPrice' | 'threshold';
const editNumberValues = (item: InventoryItem): Record<EditNumberField, string> => ({
  stock: String(item.stock),
  buyingPrice: String(item.buyingPrice),
  sellingPrice: String(item.sellingPrice),
  threshold: String(item.threshold),
});
const editNumberKind = (field: EditNumberField): InventoryNumberKind =>
  field === 'stock' || field === 'threshold' ? 'quantity' : 'price';

function ExpiryDateField({ value, onChange, disabled, errorId }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; errorId?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="vc-label mb-1">Expiry date</label>
      <input id={id} type="date" min="0001-01-01" max="9999-12-31" value={value} disabled={disabled}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId ? `${id}-hint ${errorId}` : `${id}-hint`} className="vc-input"
        onChange={event => onChange(event.target.value)} />
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted">Optional. Enter the earliest expiry of units on hand. Update it as stock changes.</p>
    </div>
  );
}

function withExpiryDate(item: InventoryItem, date: string): InventoryItem {
  const next = { ...item };
  if (isStockedCategory(item.category) && date) next.expiryDate = date;
  else delete next.expiryDate;
  return next;
}

function ItemMetric({ label, value, caption, tone }: {
  label: string; value: string; caption?: string; tone?: 'danger' | 'success';
}) {
  const labelTone = tone === 'danger' ? 'text-danger-text' : tone === 'success' ? 'text-success-text' : 'text-muted';
  const valueTone = tone === 'danger' ? 'text-danger-text-deep' : 'text-ink';
  return (
    <div className="min-w-0 rounded-[11px] border border-line bg-soft p-4">
      <p className={`text-[10.5px] font-bold uppercase tracking-wide ${labelTone}`}>{label}</p>
      <p className={`mt-1 break-words text-2xl leading-tight tabular-nums [font-family:var(--daybook-display)] ${valueTone}`}>{value}</p>
      {caption && <p className="mt-1 text-xs text-muted">{caption}</p>}
    </div>
  );
}

export const InventoryControlView = ({ 
  inventory, 
  clinicName,
  clinicLetterhead,
  onAddInventoryItem,
  onUpdateInventoryItem,
  onDeleteInventoryItem,
  searchQuery,
  onListReplaced,
  triggerToast,
  stockAlerts,
  initialItemCode,
  partialData = false,
  canEdit = true,
  showBatchPreview = false,
  liveLots,
  offline = false
}: { 
  inventory: InventoryItem[]; 
  clinicName: string;
  clinicLetterhead?: ClinicLetterhead;
  onAddInventoryItem: (item: InventoryItem) => Promise<void>;
  onUpdateInventoryItem: (item: InventoryItem) => Promise<void>;
  onDeleteInventoryItem: (itemCode: string, reviewedRevision: number) => Promise<void>;
  searchQuery: string;
  onListReplaced?: (replaced: boolean) => void;
  triggerToast: (msg: string) => void;
  stockAlerts?: React.ReactNode;
  initialItemCode?: string;
  partialData?: boolean;
  canEdit?: boolean;
  showBatchPreview?: boolean;
  liveLots?: LiveInventoryLots;
  offline?: boolean;
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [isExporting, setIsExporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [adding, setAdding] = useState(false);
  const addAction = useRef<HTMLButtonElement>(null);
  const createName = useRef<HTMLInputElement>(null);
  const [invalidEditField, setInvalidEditField] = useState('');
  const editFieldError = (field: string) => invalidEditField === field && saveError
    ? { 'aria-invalid': true, 'aria-describedby': 'inventory-edit-error' } : {};

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      await exportInventoryPdf({ clinicName, items: inventory });
      triggerToast('Inventory PDF exported.');
    } catch (error) {
      console.error('[Inventory] PDF export failed:', error);
      triggerToast('Could not export the inventory PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportRestockCsv = () => {
    const rows = buildRestockRows(inventory);
    if (rows.length === 0) {
      triggerToast('All stocked items are above threshold and not expiring within 60 days.');
      return;
    }
    downloadRestockCsv(rows, clinicName);
    triggerToast(`Restock list CSV downloaded (${rows.length} flagged ${rows.length === 1 ? 'item' : 'items'}).`);
  };

  const handlePrintRestock = () => {
    const rows = buildRestockRows(inventory);
    if (rows.length === 0) {
      triggerToast('All stocked items are above threshold and not expiring within 60 days.');
      return;
    }
    printRestockList(rows, clinicName, clinicLetterhead);
  };
  
  // Clean, dark-mode protected input form values
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<'Medicine' | 'Supplies' | 'Service' | 'Grooming'>('Medicine');
  const [stock, setStock] = useState('');
  const [buyingPrice, setBuyingPrice] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [threshold, setThreshold] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const createReview = useRef<{ details: string; itemCode: string } | null>(null);

  // States for the Inventory Edit Slide-out Drawer
  const [selectedItemSnapshot, setSelectedItem] = useState<InventoryItem | null>(() =>
    inventory.find(item => item.itemCode === initialItemCode) ?? null);
  const [missingShortcutItem, setMissingShortcutItem] = useState(() =>
    !!initialItemCode && !inventory.some(item => item.itemCode === initialItemCode));
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<InventoryItem | null>(null);
  const [editNumbers, setEditNumbers] = useState<Record<EditNumberField, string> | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const decisionCancel = useRef<HTMLButtonElement>(null);
  const editField = useRef<HTMLInputElement>(null);
  const editAction = useRef<HTMLButtonElement>(null);
  const deleteAction = useRef<HTMLButtonElement>(null);
  const unavailableAction = useRef<HTMLButtonElement>(null);
  const previousMode = useRef('closed');
  const initDialog = useCallback((element: HTMLDialogElement | null) => {
    dialog.current = element;
    if (element && !element.open) element.showModal();
  }, []);
  const currentItem = selectedItemSnapshot && inventory.find(item => item.itemCode === selectedItemSnapshot.itemCode);
  const selectedItem = isEditing ? selectedItemSnapshot : currentItem ?? selectedItemSnapshot;
  const lotManaged = !!selectedItem && (selectedItem.inventoryLotVersion === 1 || (!!liveLots && isStockedCategory(selectedItem.category)));
  const retainCatalogItem = !!selectedItem && (selectedItem.inventoryLotVersion === 1 || (lotManaged && selectedItem.stock > 0));
  const staleEdit = !!selectedItemSnapshot && !!currentItem &&
    ((currentItem.revision ?? 0) !== (selectedItemSnapshot.revision ?? 0) ||
      (currentItem.revision === undefined && JSON.stringify(currentItem) !== JSON.stringify(selectedItemSnapshot)));
  const numericDirty = !!editNumbers && !!selectedItemSnapshot &&
    (Object.keys(editNumbers) as EditNumberField[]).some(field =>
      editNumbers[field] !== String(selectedItemSnapshot[field]));
  const dirty = isEditing && !!editForm &&
    (JSON.stringify(editForm) !== JSON.stringify(selectedItemSnapshot) || numericDirty);
  const newItemDirty = adding && (
    itemName.trim() !== '' || category !== 'Medicine' || stock !== '' || buyingPrice !== ''
    || sellingPrice !== '' || threshold !== '' || expiryDate !== ''
  );
  useUnsavedDraftGuard('inventory', newItemDirty || dirty,
    newItemDirty ? 'new inventory item draft' : 'inventory item changes');
  const mode = !selectedItemSnapshot ? 'closed' : showDiscardConfirm ? 'discard' : !currentItem ? 'unavailable'
    : showDeleteConfirm ? staleEdit ? 'delete-stale' : 'delete' : isEditing ? 'edit' : 'details';
  // Short confirmations stay a compact dialog; details and editing use the
  // full Daybook drawer (full viewport on phones).
  const compactDialog = mode === 'discard' || mode === 'delete' || mode === 'delete-stale' || mode === 'unavailable';
  useLayoutEffect(() => {
    const before = previousMode.current;
    previousMode.current = mode;
    if (before === mode) return;
    if (mode === 'delete' || mode === 'delete-stale' || mode === 'discard') decisionCancel.current?.focus();
    if (mode === 'unavailable') unavailableAction.current?.focus();
    if (mode === 'edit') (before.startsWith('delete') ? deleteAction.current : editField.current)?.focus();
    if (mode === 'details' && before !== 'closed') editAction.current?.focus();
    if (mode === 'closed') {
      const target = origin.current?.isConnected ? origin.current : listHeading.current;
      target?.focus({ preventScroll: target === origin.current });
      origin.current = null;
    }
  }, [mode]);
  useLayoutEffect(() => {
    if (!adding) return;
    createName.current?.focus();
    onListReplaced?.(true);
    return () => onListReplaced?.(false);
  }, [adding, onListReplaced]);

  const returnToCatalog = () => {
    if (newItemDirty && !window.confirm('Discard this unsaved new inventory item? Your entries will be lost.')) return;
    setAdding(false);
    requestAnimationFrame(() => (addAction.current?.disabled ? listHeading.current : addAction.current)?.focus());
  };

  const setEditNumber = (field: EditNumberField, raw: string) => {
    setEditNumbers(current => current ? { ...current, [field]: raw } : current);
    const parsed = parseInventoryInput(raw, editNumberKind(field));
    if (parsed !== null) setEditForm(current => current ? { ...current, [field]: parsed } : current);
  };

  const beginEditing = (item: InventoryItem) => {
    setSelectedItem(item);
    setEditForm(item);
    setEditNumbers(editNumberValues(item));
    setIsEditing(true);
    setSaveError('');
    setInvalidEditField('');
  };

  const leaveEdit = () => {
    setShowDiscardConfirm(false);
    setIsEditing(false);
    setEditForm(null);
    setEditNumbers(null);
    setSaveError('');
    setInvalidEditField('');
  };

  const closeDrawer = () => {
    dialog.current?.close();
    leaveEdit();
    setShowDeleteConfirm(false);
    setSelectedItem(null);
  };

  const requestClose = () => {
    if (saving) return;
    if (!currentItem) {
      if (showDiscardConfirm) setShowDiscardConfirm(false);
      else if (dirty) {
        setShowDeleteConfirm(false);
        setShowDiscardConfirm(true);
      } else closeDrawer();
      return;
    }
    if (showDeleteConfirm || showDiscardConfirm) {
      setShowDeleteConfirm(false);
      setShowDiscardConfirm(false);
      setSaveError('');
    } else if (dirty) {
      setShowDiscardConfirm(true);
    } else if (isEditing) {
      leaveEdit();
    } else {
      closeDrawer();
    }
  };

  
const filteredInventory = inventory.filter(item => {
    const matchesCategory = selectedCategory === 'All' ? true : item.category === selectedCategory;
    const matchesSearch = searchQuery.trim().length === 0 ? true : item.itemName.toLowerCase().includes(searchQuery.toLowerCase()) || item.itemCode.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    setCatalogError('');

    const isService = category === 'Service' || category === 'Grooming';

    if (!itemName.trim() || itemName.length > 200) {
      setCatalogError('Enter an item name of up to 200 characters.');
      e.currentTarget.querySelector<HTMLInputElement>('#inventory-create-name')?.focus();
      return;
    }
    const numericFields: {
      id: string;
      raw: string;
      kind: InventoryNumberKind;
      label: string;
      required: boolean;
    }[] = [
      {
        id: isService ? 'inventory-create-fee' : 'inventory-create-sell',
        raw: sellingPrice,
        kind: 'price',
        label: isService ? 'service fee' : 'selling price',
        required: true,
      },
      ...(isService ? [] : [
        { id: 'inventory-create-buy', raw: buyingPrice, kind: 'price' as const, label: 'buying price', required: true },
        { id: 'inventory-create-stock', raw: stock, kind: 'quantity' as const, label: 'initial stock', required: false },
        { id: 'inventory-create-threshold', raw: threshold, kind: 'quantity' as const, label: 'low-stock alert', required: false },
      ]),
    ];
    for (const field of numericFields) {
      const input = e.currentTarget.querySelector<HTMLInputElement>(`#${field.id}`);
      const message = inventoryInputError(field.raw, field.kind, field.label, field.required, input?.validity.badInput);
      if (!message) continue;
      setCatalogError(message);
      input?.focus();
      return;
    }

    const finalStock = isService ? 999 : parseInventoryInput(stock, 'quantity') ?? 0;
    const finalThreshold = isService ? 0 : parseInventoryInput(threshold, 'quantity') ?? 0;
    const prefix = isService ? 'SRV' : 'ITM';
    const catalogDetails = {
      itemName,
      category,
      stock: finalStock,
      buyingPrice: isService ? 0 : parseInventoryInput(buyingPrice, 'price') ?? 0,
      sellingPrice: parseInventoryInput(sellingPrice, 'price') ?? 0,
      threshold: finalThreshold,
    };
    const details = JSON.stringify({ ...catalogDetails, expiryDate });
    if (createReview.current?.details !== details) {
      createReview.current = { details, itemCode: `${prefix}-${crypto.randomUUID()}` };
    }
    const newItem = withExpiryDate({ ...catalogDetails, itemCode: createReview.current.itemCode }, expiryDate);

    console.log('[UI] submitting new inventory', newItem.itemCode);
    setSaving(true);
    try { await onAddInventoryItem(newItem); }
    catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Could not save. Your input has been kept.');
      return;
    } finally { setSaving(false); }

    // Reset Form
    createReview.current = null;
    setItemName('');
    setCategory('Medicine');
    setStock('');
    setBuyingPrice('');
    setSellingPrice('');
    setThreshold('');
    setExpiryDate('');
  };

  const handleSaveEdits = async () => {
    if (!editForm || !currentItem || !canEdit || saving) return;
    setSaveError('');
    setInvalidEditField('');
    const numbers: Record<EditNumberField, string> = editNumbers ?? editNumberValues(editForm);
    const stocksUnits = editForm.category !== 'Service' && editForm.category !== 'Grooming';
    const numericFields: {
      id: string;
      raw: string;
      kind: InventoryNumberKind;
      label: string;
    }[] = [
      { id: 'inventory-edit-buy', raw: numbers.buyingPrice, kind: 'price', label: 'buying price' },
      { id: 'inventory-edit-sell', raw: numbers.sellingPrice, kind: 'price', label: 'selling price' },
      ...(stocksUnits ? [
        { id: 'inventory-edit-stock', raw: numbers.stock, kind: 'quantity' as const, label: 'current stock' },
        { id: 'inventory-edit-threshold', raw: numbers.threshold, kind: 'quantity' as const, label: 'low-stock alert threshold' },
      ] : []),
    ];
    for (const field of numericFields) {
      const input = dialog.current?.querySelector<HTMLInputElement>(`#${field.id}`);
      const message = inventoryInputError(field.raw, field.kind, field.label, true, input?.validity.badInput);
      if (!message) continue;
      setSaveError(message);
      setInvalidEditField(field.id);
      input?.focus();
      return;
    }
    const candidate: InventoryItem = {
      ...editForm,
      stock: stocksUnits ? parseInventoryInput(numbers.stock, 'quantity')! : editForm.stock,
      threshold: stocksUnits ? parseInventoryInput(numbers.threshold, 'quantity')! : editForm.threshold,
      buyingPrice: parseInventoryInput(numbers.buyingPrice, 'price')!,
      sellingPrice: parseInventoryInput(numbers.sellingPrice, 'price')!,
    };
    const validationError = inventoryValidationError(candidate);
    if (validationError) {
      setSaveError(validationError);
      const fields = dialog.current?.querySelectorAll<HTMLInputElement>('input');
      const invalid = fields && [...fields].find(input =>
        input.id === 'inventory-edit-name' ? !input.value.trim() || input.value.length > 200
          : !input.validity.valid);
      setInvalidEditField(invalid?.type === 'date' ? 'expiry' : invalid?.id ?? '');
      invalid?.focus();
      return;
    }
    console.log('[UI] saving edits for', editForm.itemCode);
    setSaving(true);
    try { await onUpdateInventoryItem(candidate); }
    catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save. Your input has been kept.');
      return;
    } finally { setSaving(false); }
    setSelectedItem(candidate);
    setIsEditing(false);
    setEditNumbers(null);
  };

  const handleDeleteItem = async () => {
    if (!selectedItem || !currentItem || staleEdit || !canEdit || saving) return;
    setSaveError('');
    console.log('[UI] deleting', selectedItem.itemCode);
    setSaving(true);
    try { await onDeleteInventoryItem(selectedItem.itemCode, selectedItem.revision ?? 0); }
    catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not delete. Nothing was removed.');
      return;
    } finally { setSaving(false); }
    closeDrawer();
  };



  return (
    <div className="relative space-y-3 sm:space-y-6">
       {!canEdit && <p role="status" className="rounded-[11px] border border-warning-stroke bg-warning-wash p-3 text-sm text-warning-text-deep">Inventory is read-only. Changes require an online clinic session.</p>}
      {partialData && <p role="note" className="rounded-[11px] border border-warning-stroke bg-warning-wash p-3 text-sm text-warning-text-deep">
        Search, counts and PDF exports cover loaded inventory only. Load more items below.
      </p>}
        
      {/* --- SLIDE-OUT INVENTORY DETAILS & EDIT DRAWER --- */}
      {selectedItem && 
        <dialog ref={initDialog} aria-label="Inventory item details"
          onCancel={event => { event.preventDefault(); requestClose(); }}
          onClick={event => { if (event.target === event.currentTarget) requestClose(); }}
          className={compactDialog
            ? 'fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-[14px] border border-line bg-panel p-0 text-ink shadow-2xl backdrop:bg-[#10261ec9]'
            : 'daybook-dialog fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl overflow-hidden border-l border-line p-0 text-ink shadow-2xl'}>
          <div className="flex h-full flex-col">
            {offline && <div role="status" className="shrink-0 border-b border-warning-stroke bg-warning-wash px-4 py-2 text-sm text-warning-text-max">
              <OfflineBannerMessage />
            </div>}
            {mode === 'unavailable' ? (
              <div className="vc-section p-6">
                <p role="status">Item no longer available.</p>
                <button ref={unavailableAction} type="button" disabled={saving} onClick={requestClose} className="vc-btn w-fit">Close</button>
              </div>
            ) : showDeleteConfirm || showDiscardConfirm ? (
              <section aria-labelledby="inventory-decision" className="vc-section overflow-y-auto p-6">
                <h2 id="inventory-decision" className="daybook-directory-heading">
                  {showDeleteConfirm ? 'Delete catalog item?' : 'Discard unsaved changes?'}
                </h2>
                <p className="wrap-anywhere font-semibold">{selectedItem.itemName} · <span className="font-mono">{selectedItem.itemCode}</span></p>
                <p className="text-sm text-muted">{mode === 'delete-stale' ? 'This item changed. Reopen it before confirming deletion.' : showDeleteConfirm
                  ? 'This permanently removes the item from the catalog and cannot be undone.'
                  : 'Your changes to this item will be lost.'}</p>
                {saveError && <p role="alert" className="rounded-[11px] bg-danger-wash p-3 text-sm text-danger-text-deep">{saveError}</p>}
                <div className="flex flex-wrap gap-3">
                  <button ref={decisionCancel} type="button" disabled={saving} onClick={requestClose} className="vc-btn">
                    {showDeleteConfirm ? 'Cancel' : 'Keep editing'}
                  </button>
                  {mode !== 'delete-stale' && <button type="button" disabled={saving || (showDeleteConfirm && !canEdit)}
                    onClick={showDeleteConfirm ? handleDeleteItem : currentItem ? leaveEdit : closeDrawer}
                    className="vc-btn vc-btn-danger">
                    {showDeleteConfirm ? 'Yes, Confirm Delete' : 'Discard changes'}
                  </button>}
                </div>
              </section>
            ) : <>
            {/* Drawer Header */}
            <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <p className="vc-kicker">{isEditing ? 'Editing catalog record' : 'Catalog record'}</p>
                <h2 className="daybook-patient-name wrap-anywhere text-ink">
                  {isEditing ? `Editing Catalog Item` : selectedItem.itemName}
                </h2>
                <p className="daybook-identity mt-1 text-xs text-muted">
                  Item Code: {selectedItem.itemCode} | {selectedItem.category}{selectedItem.inventoryRetired && ' | Retired — reconciliation only'}
                </p>
              </div>
              <button type="button" aria-label="Close inventory item"
                 onClick={requestClose}
                 disabled={saving}
                className="vc-btn shrink-0 px-2"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            {/* Drawer Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 sm:p-6 sm:space-y-6">
              {isEditing && editForm ? (
                <fieldset disabled={!canEdit || saving} className="min-w-0 space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  
                  <div className="vc-card vc-section">
                    <h3 className="vc-kicker flex items-center gap-2">
                      <Package className="w-4 h-4" /> Item Details
                    </h3>
                    <div>
                      <label htmlFor="inventory-edit-name" className="vc-label mb-1">Item Name / Description</label>
                      <input 
                        id="inventory-edit-name"
                        {...editFieldError('inventory-edit-name')}
                        ref={editField}
                        type="text" 
                        className="vc-input"
                        value={editForm.itemName} 
                        onChange={e => setEditForm({ ...editForm, itemName: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label htmlFor="inventory-edit-category" className="vc-label mb-1">Item category</label>
                      <select 
                        id="inventory-edit-category"
                        className="vc-input"
                        value={editForm.category}
                        disabled={lotManaged}
                        onChange={e => setEditForm(withExpiryDate({
                          ...editForm, category: e.target.value as InventoryItem['category'],
                        }, editForm.expiryDate ?? ''))}
                      >
                        <option value="Medicine">Medicine</option>
                        <option value="Supplies">Clinical Supplies</option>
                        <option value="Service">Medical Service / Procedure</option>
                        <option value="Grooming">Grooming Service</option>
                      </select>
                    </div>
                    {editForm.category !== 'Service' && editForm.category !== 'Grooming' && (
                      <div>
                        <label htmlFor="inventory-edit-stock" className="vc-label mb-1">Current Stock Level (units)</label>
                        <input 
                          id="inventory-edit-stock"
                          {...editFieldError('inventory-edit-stock')}
                          type="number"
                          min="0"
                          step="1"
                          className="vc-input tabular-nums"
                          value={editNumbers?.stock ?? String(editForm.stock)}
                          disabled={lotManaged}
                          onChange={e => setEditNumber('stock', e.target.value)}
                        />
                      </div>
                    )}
                    {isStockedCategory(editForm.category) && <ExpiryDateField value={editForm.expiryDate ?? ''}
                      errorId={invalidEditField === 'expiry' && saveError ? 'inventory-edit-error' : undefined}
                      disabled={lotManaged || !canEdit || saving} onChange={date => setEditForm(withExpiryDate(editForm, date))} />}
                    {lotManaged && <p className="text-xs text-muted">Use Stock batches to change inventory counts and expiry.</p>}
                  </div>

                  <div className="vc-card vc-section">
                    <h3 className="vc-kicker flex items-center gap-2">
                      <TrendingUp className="w-4 h-4" /> Pricing &amp; Thresholds
                    </h3>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="inventory-edit-buy" className="vc-label mb-1">Buying Price (PHP)</label>
                        <input 
                          id="inventory-edit-buy"
                          {...editFieldError('inventory-edit-buy')}
                          type="number"
                          min="0"
                          step="0.01"
                          className="vc-input tabular-nums"
                          value={editNumbers?.buyingPrice ?? String(editForm.buyingPrice)}
                          onChange={e => setEditNumber('buyingPrice', e.target.value)}
                        />
                      </div>
                      <div>
                        <label htmlFor="inventory-edit-sell" className="vc-label mb-1">Selling Price (PHP)</label>
                        <input 
                          id="inventory-edit-sell"
                          {...editFieldError('inventory-edit-sell')}
                          type="number"
                          min="0"
                          step="0.01"
                          className="vc-input tabular-nums"
                          value={editNumbers?.sellingPrice ?? String(editForm.sellingPrice)}
                          onChange={e => setEditNumber('sellingPrice', e.target.value)}
                        />
                      </div>
                      {editForm.category !== 'Service' && editForm.category !== 'Grooming' && (
                        <div className="sm:col-span-2">
                          <label htmlFor="inventory-edit-threshold" className="vc-label mb-1">Low-Stock Alert Threshold (units)</label>
                          <input 
                            id="inventory-edit-threshold"
                            {...editFieldError('inventory-edit-threshold')}
                            type="number"
                            min="0"
                            step="1"
                            className="vc-input tabular-nums"
                            value={editNumbers?.threshold ?? String(editForm.threshold)}
                            onChange={e => setEditNumber('threshold', e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="vc-section rounded-[11px] border border-danger-stroke bg-danger-wash p-4">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-danger-text-deep">
                      <AlertCircle className="w-4 h-4 text-danger-icon" /> Danger Zone
                    </h3>
                    <p className="text-xs leading-relaxed text-danger-text">
                      {retainCatalogItem ? 'This item is retained for stock and lot history.' : 'Permanently deleting this item removes it completely from the catalog. This action cannot be undone.'}
                    </p>
                    
                      <button 
                        ref={deleteAction}
                        type="button"
                        disabled={!canEdit || saving || retainCatalogItem}
                        onClick={() => { setSaveError(''); setShowDeleteConfirm(true); }}
                        className="vc-btn vc-btn-danger w-fit"
                      >
                        <Trash2 className="w-4 h-4" /> Delete Catalog Item
                      </button>
                  </div>
                </fieldset>
              ) : (
                <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  <div className="vc-card vc-section">
                    <div className="vc-section-head">
                      <div>
                        <p className="vc-kicker">On hand</p>
                        <h3 className="daybook-directory-heading">Item Summary</h3>
                      </div>
                      <span className="vc-badge">{selectedItem.category}</span>
                    </div>
                    {selectedItem.category !== 'Service' && selectedItem.category !== 'Grooming' ? (
                      <div className="grid grid-cols-2 gap-3">
                        <ItemMetric label="In stock" value={String(selectedItem.stock)} caption="units on hand"
                          tone={selectedItem.stock === 0 ? 'danger' : undefined} />
                        <ItemMetric label="Alert threshold" value={String(selectedItem.threshold)} caption="low-stock level" />
                        <div role="group" aria-label="Expiry date" className="col-span-2 rounded-[11px] border border-line bg-soft p-4">
                          <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted">Expiry date</p>
                          <p className="mt-1 break-words text-sm font-semibold text-ink">{selectedItem.expiryDate || 'Not recorded'}</p>
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3">
                        <ItemMetric label="Availability" value="∞" caption="Service (no stock)" />
                      </div>
                    )}
                  </div>

                   {(showBatchPreview || liveLots) && isStockedCategory(selectedItem.category) &&
                     <InventoryBatchPreview key={selectedItem.itemCode} item={selectedItem} live={liveLots} />}

                  <div className="vc-card vc-section">
                    <div className="vc-section-head">
                      <div>
                        <p className="vc-kicker">Catalog pricing</p>
                        <h3 className="daybook-directory-heading">Pricing Matrix</h3>
                      </div>
                      <span className="vc-badge">PHP</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <ItemMetric label="Cost price" value={`PHP ${selectedItem.buyingPrice.toFixed(2)}`} caption="Buying price" />
                      <ItemMetric label="Selling price" value={`PHP ${selectedItem.sellingPrice.toFixed(2)}`} caption="Catalog sale price" tone="success" />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer Actions */}
            {saveError && <p id="inventory-edit-error" role="alert" className="shrink-0 border-t border-danger-stroke bg-danger-wash px-4 py-2 text-sm text-danger-text-deep">{saveError}</p>}
            <div className="flex gap-3 border-t border-line bg-panel p-4">
              {isEditing ? (
                <>
                  <button disabled={saving} onClick={requestClose} className="vc-btn flex-1">
                    Cancel Edits
                  </button>
                  <button disabled={!canEdit || saving} onClick={handleSaveEdits} className="vc-btn vc-btn-primary flex-1">
                    Save Changes
                  </button>
                </>
              ) : (
                 <button ref={editAction} disabled={!canEdit || selectedItem.inventoryRetired} onClick={() => beginEditing(selectedItem)} className="vc-btn vc-btn-primary w-full">
                  Edit Item Details
                </button>
              )}
            </div>
            </>}
          </div>
        </dialog>
                }

      <div className="vc-page-heading">
        <div>
          <p className="vc-kicker">Clinic supplies / Catalog</p>
          <h2 className="daybook-title">Inventory</h2>
          <p className="mt-1 hidden text-sm text-muted sm:block">Service control · amounts in PHP · stock counted in units on hand.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!adding && <button ref={addAction} type="button" disabled={!canEdit} className="vc-btn vc-btn-primary"
            onClick={() => setAdding(true)}>Add item or service</button>}
          <button type="button" onClick={handleExportRestockCsv} disabled={inventory.length === 0} className="vc-btn" title="Export low-stock and expiring items as CSV">
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
            Restock CSV
          </button>
          <button type="button" onClick={handlePrintRestock} disabled={inventory.length === 0} className="vc-btn" title="Print grouped low-stock and expiry restock sheet">
            <Printer className="w-4 h-4" aria-hidden="true" />
            Print Restock
          </button>
          <button type="button" onClick={handleExportPdf} disabled={isExporting || inventory.length === 0} className="vc-btn">
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Export PDF
          </button>
        </div>
      </div>

      {missingShortcutItem && <p role="status" className="vc-note">Item no longer available.</p>}

      {/* Category Toggle Filters */}
      {stockAlerts && <div hidden={adding}>{stockAlerts}</div>}
      {!adding && <div className="vc-chip-row">
        {['All', 'Medicine', 'Supplies', 'Service', 'Grooming'].map(cat => (
          <button
            key={cat}
            type="button"
            aria-pressed={selectedCategory === cat}
            onClick={() => setSelectedCategory(cat)}
            className={`vc-btn vc-btn-sm ${selectedCategory === cat ? 'vc-btn-primary' : ''}`}
          >
            {cat}
          </button>
        ))}
      </div>}

      <div>
        {adding && <div className="vc-card h-fit">
          <button type="button" className="vc-btn mb-4" disabled={saving} onClick={returnToCatalog}>Back to catalog</button>
          <div className="vc-section-head mb-4 border-b border-line pb-3">
            <div>
              <p className="vc-kicker">New catalog record</p>
              <h3 className="daybook-directory-heading flex items-center gap-2">
                <PlusCircle className="h-5 w-5 text-brand-text" />
                New Item / Service
              </h3>
            </div>
          </div>
          
          <form onSubmit={handleSubmit} noValidate aria-label="New inventory item" className="space-y-4">
            {catalogError && <p id="inventory-create-error" role="alert" className="rounded-[11px] bg-danger-wash p-3 text-sm text-danger-text-deep">{catalogError}</p>}
            <fieldset disabled={!canEdit || saving} className="contents">
            <div>
              <label htmlFor="inventory-create-name" className="vc-label mb-1">Name / Procedure Description *</label>
              <input 
                id="inventory-create-name"
                ref={createName}
                type="text" 
                className="vc-input"
                placeholder="e.g. Ketoconazole 200mg" 
                value={itemName} 
                onChange={e => setItemName(e.target.value)} 
                required 
              />
            </div>

            <div>
              <label htmlFor="inventory-create-category" className="vc-label mb-1">Catalog Classification</label>
              <select 
                id="inventory-create-category"
                className="vc-input"
                value={category}
                onChange={e => {
                  const value = e.target.value as InventoryItem['category'];
                  setCategory(value);
                  if (!isStockedCategory(value)) setExpiryDate('');
                }}
              >
                <option value="Medicine">Medicine</option>
                <option value="Supplies">Clinical Supplies</option>
                <option value="Service">Medical Service / Procedure</option>
                <option value="Grooming">Grooming Service</option>
              </select>
            </div>

            {category !== 'Service' && category !== 'Grooming' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="inventory-create-stock" className="vc-label mb-1">Initial Stock (units)</label>
                  <input 
                    id="inventory-create-stock"
                    min="0"
                    step="1"
                    type="number" 
                    className="vc-input tabular-nums"
                    placeholder="e.g. 50"
                    value={stock}
                    onChange={e => setStock(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="inventory-create-threshold" className="vc-label mb-1">Low-Stock Alert (units)</label>
                  <input 
                    id="inventory-create-threshold"
                    min="0"
                    step="1"
                    type="number" 
                    className="vc-input tabular-nums"
                    placeholder="e.g. 10"
                    value={threshold}
                    onChange={e => setThreshold(e.target.value)}
                  />
                </div>
              </div>
            )}

            {isStockedCategory(category) && <ExpiryDateField value={expiryDate} onChange={setExpiryDate} />}

            {category === 'Service' || category === 'Grooming' ? (
              <div className="pt-2">
                <label htmlFor="inventory-create-fee" className="vc-label mb-1">
                  Service Fee (PHP) *
                </label>
                <input
                  id="inventory-create-fee"
                  min="0"
                  type="number"
                  step="0.01"
                  className="vc-input tabular-nums"
                  placeholder="0.00"
                  value={sellingPrice}
                  onChange={e => setSellingPrice(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div className="grid gap-4 pt-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="inventory-create-buy" className="vc-label mb-1">
                    Buying Price (PHP) *
                  </label>
                  <input
                    id="inventory-create-buy"
                    min="0"
                    type="number"
                    step="0.01"
                    className="vc-input tabular-nums"
                    placeholder="0.00"
                    value={buyingPrice}
                    onChange={e => setBuyingPrice(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label htmlFor="inventory-create-sell" className="vc-label mb-1">
                    Selling Price (PHP) *
                  </label>
                  <input
                    id="inventory-create-sell"
                    min="0"
                    type="number"
                    step="0.01"
                    className="vc-input tabular-nums"
                    placeholder="0.00"
                    value={sellingPrice}
                    onChange={e => setSellingPrice(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}

            <button 
              type="submit" 
              className="vc-btn vc-btn-primary mt-4 w-full"
            >
              Add to Catalog
            </button>
            </fieldset>
          </form>
        </div>}

        <div hidden={adding} className="overflow-hidden rounded-[11px] border border-line bg-panel shadow-[0_2px_10px_#243e5607]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-soft p-3 sm:px-5 sm:py-4">
            <h3 ref={listHeading} tabIndex={-1} className="daybook-directory-heading">Unified Catalog List</h3>
            <span className="vc-badge">{filteredInventory.length} items listed</span>
          </div>

          <div className="overflow-x-auto">
            <table className="vc-table daybook-directory" aria-label="Inventory catalog">
              <thead>
                <tr>
                  <th>Item description</th>
                  <th className="hidden lg:table-cell">Code</th>
                  <th className="text-center">Stock level</th>
                  <th className="hidden text-right lg:table-cell">Cost price</th>
                  <th className="hidden text-right lg:table-cell">Sale price</th>
                  <th className="hidden text-right lg:table-cell">Margin %</th>
                </tr>
              </thead>
              <tbody>
                {filteredInventory.map((item) => {
                  const isService = item.category === 'Service' || item.category === 'Grooming';
                  const lowStock = item.threshold > 0 && item.stock <= item.threshold;
                  const marginValue = item.sellingPrice - item.buyingPrice;
                  const marginPct = item.sellingPrice > 0 ? (marginValue / item.sellingPrice) * 100 : 0;

                  return (
                    <tr 
                      key={item.itemCode}
                      onClick={event => {
                        origin.current = event.currentTarget.querySelector('button');
                        setMissingShortcutItem(false);
                        setSelectedItem(item);
                        setEditForm(item);
                        setEditNumbers(editNumberValues(item));
                        setIsEditing(false);
                        setShowDeleteConfirm(false);
                        setSaveError('');
                        setInvalidEditField('');
                      }}
                      className="group cursor-pointer transition-colors hover:bg-soft"
                    >
                      <td>
                        <div className="min-w-0">
                          <button type="button" className="daybook-chart-link min-h-11 text-left text-base text-ink" title={`View details for ${item.itemName}`}>{item.itemName}</button>
                          <p className="mt-1 text-[11px] tracking-wide text-muted lg:hidden">
                            <span className="font-mono">{item.itemCode}</span> · {item.category}
                          </p>
                          <span className="mt-0.5 hidden text-[10px] font-bold uppercase tracking-wider text-muted lg:block">{item.category}</span>
                        </div>
                      </td>
                      <td className="hidden lg:table-cell"><span className="font-mono text-xs text-muted">{item.itemCode}</span></td>
                      <td className="text-left lg:text-center">
                        <div className="flex flex-wrap items-center justify-start gap-2 lg:justify-center">
                          {isService ? (
                            <span className="vc-badge">Service</span>
                          ) : (
                            <span className={`vc-badge ${item.stock === 0 ? 'vc-badge-red' : lowStock ? 'vc-badge-amber' : 'vc-badge-teal'}`}>
                              {item.stock} {item.stock === 1 ? 'unit' : 'units'}
                            </span>
                          )}
                        </div>
                        {!isService && <p className="mt-1 text-xs text-muted">
                           {item.inventoryRetired ? 'Retired — held'
                             : item.stock === 0 ? 'Out of stock'
                             : liveLots || item.inventoryLotVersion === 1 ? 'On hand · see Stock alerts for dispensable stock'
                             : lowStock ? 'Low stock' : item.threshold > 0 ? 'Above reorder threshold' : 'No reorder threshold'}
                          <br />{item.expiryDate ? `Expiry: ${item.expiryDate}` : 'Expiry not recorded'}
                        </p>}
                      </td>
                      <td className="hidden text-right lg:table-cell">
                        <span className="tabular-nums text-ink">PHP {item.buyingPrice.toFixed(2)}</span>
                      </td>
                      <td className="hidden text-right lg:table-cell">
                        <span className="font-semibold tabular-nums text-ink">PHP {item.sellingPrice.toFixed(2)}</span>
                      </td>
                      <td className="hidden text-right lg:table-cell">
                        <span className="font-semibold tabular-nums text-success-text">{isService ? 'N/A' : `${marginPct.toFixed(0)}%`}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filteredInventory.length === 0 && <p className="vc-empty m-3">No items match this category and search.</p>}
        </div>
      </div>
    </div>
  );
};
