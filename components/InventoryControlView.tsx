"use client";

import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { Package, AlertCircle, TrendingUp, PlusCircle, X, Trash2, Download, Loader2 } from 'lucide-react';
import type { InventoryItem } from '@/types';
import { exportInventoryPdf } from '@/lib/pdf';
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
      <label htmlFor={id} className="mb-1 block text-xs font-bold text-content-copy">Expiry date</label>
      <input id={id} type="date" min="0001-01-01" max="9999-12-31" value={value} disabled={disabled}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId ? `${id}-hint ${errorId}` : `${id}-hint`} className="vc-input w-full"
        onChange={event => onChange(event.target.value)} />
      <p id={`${id}-hint`} className="mt-1 text-xs text-content-hint">Optional. Enter the earliest expiry of units on hand. Update it as stock changes.</p>
    </div>
  );
}

function withExpiryDate(item: InventoryItem, date: string): InventoryItem {
  const next = { ...item };
  if (isStockedCategory(item.category) && date) next.expiryDate = date;
  else delete next.expiryDate;
  return next;
}

export const InventoryControlView = ({ 
  inventory, 
  clinicName,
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
       {!canEdit && <p role="status" className="rounded-xl border border-warning-stroke bg-warning-wash p-3 text-sm text-warning-text-deep">Inventory is read-only. Changes require an online clinic session.</p>}
      {partialData && <p role="note" className="rounded-xl border border-warning-stroke bg-warning-wash p-3 text-sm text-warning-text-deep">
        Search, counts and PDF exports cover loaded inventory only. Load more items below.
      </p>}
        
      {/* --- SLIDE-OUT INVENTORY DETAILS & EDIT DRAWER --- */}
      {selectedItem && 
        <dialog ref={initDialog} aria-label="Inventory item details"
          onCancel={event => { event.preventDefault(); requestClose(); }}
          onClick={event => { if (event.target === event.currentTarget) requestClose(); }}
          className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl overflow-hidden border-l border-outline-soft bg-panel-subtle p-0 text-content-heading shadow-2xl backdrop:bg-slate-900/40 backdrop:backdrop-blur-sm">
          <div className="flex h-full flex-col">
            {offline && <div role="status" className="shrink-0 border-b border-warning-stroke bg-warning-wash px-4 py-2 text-sm text-warning-text-max">
              <OfflineBannerMessage />
            </div>}
            {mode === 'unavailable' ? (
              <div className="space-y-4 p-6">
                <p role="status">Item no longer available.</p>
                <button ref={unavailableAction} type="button" disabled={saving} onClick={requestClose} className="vc-btn">Close</button>
              </div>
            ) : showDeleteConfirm || showDiscardConfirm ? (
              <section aria-labelledby="inventory-decision" className="space-y-4 overflow-y-auto p-6">
                <h2 id="inventory-decision" className="text-xl font-bold">
                  {showDeleteConfirm ? 'Delete catalog item?' : 'Discard unsaved changes?'}
                </h2>
                <p className="wrap-anywhere font-semibold">{selectedItem.itemName} · {selectedItem.itemCode}</p>
                <p>{mode === 'delete-stale' ? 'This item changed. Reopen it before confirming deletion.' : showDeleteConfirm
                  ? 'This permanently removes the item from the catalog and cannot be undone.'
                  : 'Your changes to this item will be lost.'}</p>
                {saveError && <p role="alert" className="rounded-xl bg-danger-wash p-3 text-sm text-danger-text-deep">{saveError}</p>}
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
            <div className="bg-panel border-b border-outline-soft px-6 py-4 flex items-center justify-between sticky top-0 z-10">
              <div>
                <h2 className="text-xl font-bold text-content-heading">
                  {isEditing ? `Editing Catalog Item` : selectedItem.itemName}
                </h2>
                <p className="text-sm text-content-hint">
                  Item Code: {selectedItem.itemCode} | {selectedItem.category}{selectedItem.inventoryRetired && ' | Retired — reconciliation only'}
                </p>
              </div>
              <button type="button" aria-label="Close inventory item"
                 onClick={requestClose}
                 disabled={saving}
                className="p-2 text-content-faint hover:bg-panel-raised hover:text-content-secondary rounded-full transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Drawer Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {isEditing && editForm ? (
                <fieldset disabled={!canEdit || saving} className="min-w-0 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  
                  <div className="bg-panel rounded-2xl p-5 border border-outline-soft shadow-sm space-y-4">
                    <h3 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-2">
                      <Package className="w-4 h-4" /> Item Details
                    </h3>
                    <div>
                      <label htmlFor="inventory-edit-name" className="text-xs font-bold text-content-copy block mb-1">Item Name / Description</label>
                      <input 
                        id="inventory-edit-name"
                        {...editFieldError('inventory-edit-name')}
                        ref={editField}
                        type="text" 
                        className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                        value={editForm.itemName} 
                        onChange={e => setEditForm({ ...editForm, itemName: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label htmlFor="inventory-edit-category" className="text-xs font-bold text-content-copy block mb-1">Item category</label>
                      <select 
                        id="inventory-edit-category"
                        className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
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
                        <label htmlFor="inventory-edit-stock" className="text-xs font-bold text-content-copy block mb-1">Current Stock Level (units)</label>
                        <input 
                          id="inventory-edit-stock"
                          {...editFieldError('inventory-edit-stock')}
                          type="number"
                          min="0"
                          step="1"
                          className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                          value={editNumbers?.stock ?? String(editForm.stock)}
                          disabled={lotManaged}
                          onChange={e => setEditNumber('stock', e.target.value)}
                        />
                      </div>
                    )}
                    {isStockedCategory(editForm.category) && <ExpiryDateField value={editForm.expiryDate ?? ''}
                      errorId={invalidEditField === 'expiry' && saveError ? 'inventory-edit-error' : undefined}
                      disabled={lotManaged || !canEdit || saving} onChange={date => setEditForm(withExpiryDate(editForm, date))} />}
                    {lotManaged && <p className="text-xs text-content-hint">Use Stock batches to change inventory counts and expiry.</p>}
                  </div>

                  <div className="bg-panel rounded-2xl p-5 border border-outline-soft shadow-sm space-y-4">
                    <h3 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-2">
                      <TrendingUp className="w-4 h-4" /> Pricing & Thresholds
                    </h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="inventory-edit-buy" className="text-xs font-bold text-content-copy block mb-1">Buying Price (PHP)</label>
                        <input 
                          id="inventory-edit-buy"
                          {...editFieldError('inventory-edit-buy')}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                          value={editNumbers?.buyingPrice ?? String(editForm.buyingPrice)}
                          onChange={e => setEditNumber('buyingPrice', e.target.value)}
                        />
                      </div>
                      <div>
                        <label htmlFor="inventory-edit-sell" className="text-xs font-bold text-content-copy block mb-1">Selling Price (PHP)</label>
                        <input 
                          id="inventory-edit-sell"
                          {...editFieldError('inventory-edit-sell')}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                          value={editNumbers?.sellingPrice ?? String(editForm.sellingPrice)}
                          onChange={e => setEditNumber('sellingPrice', e.target.value)}
                        />
                      </div>
                      {editForm.category !== 'Service' && editForm.category !== 'Grooming' && (
                        <div className="col-span-2">
                          <label htmlFor="inventory-edit-threshold" className="text-xs font-bold text-content-copy block mb-1">Low-Stock Alert Threshold (units)</label>
                          <input 
                            id="inventory-edit-threshold"
                            {...editFieldError('inventory-edit-threshold')}
                            type="number"
                            min="0"
                            step="1"
                            className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                            value={editNumbers?.threshold ?? String(editForm.threshold)}
                            onChange={e => setEditNumber('threshold', e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-danger-wash rounded-2xl p-5 border border-danger-stroke shadow-sm space-y-3">
                    <h3 className="text-sm font-bold text-danger-text-deep flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-danger-icon" /> Danger Zone
                    </h3>
                    <p className="text-xs text-danger-text leading-relaxed">
                      {retainCatalogItem ? 'This item is retained for stock and lot history.' : 'Permanently deleting this item removes it completely from the catalog. This action cannot be undone.'}
                    </p>
                    
                      <button 
                        ref={deleteAction}
                        type="button"
                        disabled={!canEdit || saving || retainCatalogItem}
                        onClick={() => { setSaveError(''); setShowDeleteConfirm(true); }}
                        className="flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition-all shadow-sm"
                      >
                        <Trash2 className="w-4 h-4" /> Delete Catalog Item
                      </button>
                  </div>
                </fieldset>
              ) : (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  <div className="bg-panel rounded-2xl p-5 border border-outline-soft shadow-sm space-y-4">
                    <h3 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-2">
                      <Package className="w-4 h-4" /> Item Summary
                    </h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="col-span-2">
                        <p className="text-xs text-content-hint mb-1">Category</p>
                        <p className="text-sm font-bold text-content-heading">{selectedItem.category}</p>
                      </div>
                      {selectedItem.category !== 'Service' && selectedItem.category !== 'Grooming' ? (
                        <>
                          <div>
                            <p className="text-xs text-content-hint mb-1">In Stock</p>
                            <p className={`text-lg font-black ${selectedItem.stock <= selectedItem.threshold ? 'text-danger-icon' : 'text-content-heading'}`}>
                              {selectedItem.stock} units
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-content-hint mb-1">Alert Threshold</p>
                            <p className="text-lg font-bold text-content-copy">{selectedItem.threshold} units</p>
                          </div>
                          <div role="group" aria-label="Expiry date" className="col-span-2">
                            <p className="text-xs text-content-hint mb-1">Expiry date</p>
                            <p className="text-sm font-bold text-content-heading">{selectedItem.expiryDate || 'Not recorded'}</p>
                          </div>
                        </>
                      ) : (
                        <div className="col-span-2">
                          <p className="text-xs text-content-hint mb-1">Availability</p>
                          <span className="text-sm font-bold text-content-faint">∞ Service (Unlimited)</span>
                        </div>
                      )}
                    </div>
                  </div>

                   {(showBatchPreview || liveLots) && isStockedCategory(selectedItem.category) &&
                     <InventoryBatchPreview key={selectedItem.itemCode} item={selectedItem} live={liveLots} />}

                  <div className="bg-panel rounded-2xl p-5 border border-outline-soft shadow-sm space-y-4">
                    <h3 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-2">
                      <TrendingUp className="w-4 h-4" /> Pricing Matrix
                    </h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="bg-panel-subtle p-4 rounded-xl border border-hairline">
                        <p className="text-xs text-content-hint mb-1">Cost Price</p>
                        <p className="text-lg font-bold text-content-copy">PHP {selectedItem.buyingPrice.toFixed(2)}</p>
                      </div>
                      <div className="bg-success-wash p-4 rounded-xl border border-success-stroke-soft">
                        <p className="text-xs text-success-icon font-bold mb-1">Selling Price</p>
                        <p className="text-xl font-black text-success-text">PHP {selectedItem.sellingPrice.toFixed(2)}</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer Actions */}
            {saveError && <p id="inventory-edit-error" role="alert" className="shrink-0 bg-danger-wash px-4 py-2 text-sm text-danger-text-deep">{saveError}</p>}
            <div className="p-4 border-t border-outline-soft bg-panel flex gap-3">
              {isEditing ? (
                <>
                  <button disabled={saving} onClick={requestClose} className="flex-1 bg-panel border border-outline text-content-title font-bold py-3 rounded-xl hover:bg-panel-subtle transition-colors shadow-sm">
                    Cancel Edits
                  </button>
                  <button disabled={!canEdit || saving} onClick={handleSaveEdits} className="flex-1 bg-teal-600 text-white font-bold py-3 rounded-xl hover:bg-teal-700 transition-colors shadow-md shadow-teal-600/20">
                    Save Changes
                  </button>
                </>
              ) : (
                 <button ref={editAction} disabled={!canEdit || selectedItem.inventoryRetired} onClick={() => beginEditing(selectedItem)} className="vc-btn vc-btn-primary w-full py-3">
                  Edit Item Details
                </button>
              )}
            </div>
            </>}
          </div>
        </dialog>
                }

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-ink sm:text-2xl">Inventory &amp; Service Control</h2>
        <div className="flex flex-wrap gap-2">
          {!adding && <button ref={addAction} type="button" disabled={!canEdit} className="vc-btn vc-btn-primary"
            onClick={() => setAdding(true)}>Add item or service</button>}
          <button type="button" onClick={handleExportPdf} disabled={isExporting || inventory.length === 0} className="vc-btn">
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Export PDF
          </button>
        </div>
      </div>

      {missingShortcutItem && <p role="status" className="vc-note">Item no longer available.</p>}

      {/* Category Toggle Filters */}
      {stockAlerts && <div hidden={adding}>{stockAlerts}</div>}
      {!adding && <div className="flex flex-wrap gap-1 sm:gap-2">
        {['All', 'Medicine', 'Supplies', 'Service', 'Grooming'].map(cat => (
          <button
            key={cat}
            type="button"
            aria-pressed={selectedCategory === cat}
            onClick={() => setSelectedCategory(cat)}
            className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all sm:px-4 ${
              selectedCategory === cat
                ? 'border-accent bg-accent text-white shadow-sm'
                : 'border-line bg-panel text-muted hover:bg-soft'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>}

      <div>
        {adding && <div className="h-fit rounded-[14px] border border-line bg-panel p-6 shadow-[0_2px_10px_#243e5607]">
          <button type="button" className="vc-btn mb-4" disabled={saving} onClick={returnToCatalog}>Back to catalog</button>
          <h3 className="mb-6 flex items-center gap-2 border-b border-line pb-4 text-lg font-bold text-ink">
            <PlusCircle className="text-brand-text w-5 h-5" />
            New Item / Service
          </h3>
          
          <form onSubmit={handleSubmit} noValidate aria-label="New inventory item" className="space-y-4">
            {catalogError && <p id="inventory-create-error" role="alert" className="rounded-xl bg-danger-wash p-3 text-sm text-danger-text-deep">{catalogError}</p>}
            <fieldset disabled={!canEdit || saving} className="contents">
            <div>
              <label htmlFor="inventory-create-name" className="text-xs font-bold text-content-copy block mb-1">Name / Procedure Description *</label>
              <input 
                id="inventory-create-name"
                ref={createName}
                type="text" 
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                placeholder="e.g. Ketoconazole 200mg" 
                value={itemName} 
                onChange={e => setItemName(e.target.value)} 
                required 
              />
            </div>

            <div>
              <label htmlFor="inventory-create-category" className="text-xs font-bold text-content-copy block mb-1">Catalog Classification</label>
              <select 
                id="inventory-create-category"
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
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
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="inventory-create-stock" className="text-xs font-bold text-content-copy block mb-1">Initial Stock (units)</label>
                  <input 
                    id="inventory-create-stock"
                    min="0"
                    step="1"
                    type="number" 
                    className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="e.g. 50"
                    value={stock}
                    onChange={e => setStock(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="inventory-create-threshold" className="text-xs font-bold text-content-copy block mb-1">Low-Stock Alert (units)</label>
                  <input 
                    id="inventory-create-threshold"
                    min="0"
                    step="1"
                    type="number" 
                    className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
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
                <label htmlFor="inventory-create-fee" className="text-xs font-bold text-content-copy block mb-1">
                  Service Fee (PHP) *
                </label>
                <input
                  id="inventory-create-fee"
                  min="0"
                  type="number"
                  step="0.01"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                  placeholder="0.00"
                  value={sellingPrice}
                  onChange={e => setSellingPrice(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div>
                  <label htmlFor="inventory-create-buy" className="text-xs font-bold text-content-copy block mb-1">
                    Buying Price (PHP) *
                  </label>
                  <input
                    id="inventory-create-buy"
                    min="0"
                    type="number"
                    step="0.01"
                    className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                    value={buyingPrice}
                    onChange={e => setBuyingPrice(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label htmlFor="inventory-create-sell" className="text-xs font-bold text-content-copy block mb-1">
                    Selling Price (PHP) *
                  </label>
                  <input
                    id="inventory-create-sell"
                    min="0"
                    type="number"
                    step="0.01"
                    className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title font-bold focus:ring-2 focus:ring-teal-500 outline-none"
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
              className="vc-btn vc-btn-primary mt-4 w-full py-3"
            >
              Add to Catalog
            </button>
            </fieldset>
          </form>
        </div>}

        <div hidden={adding} className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-[0_2px_10px_#243e5607]">
          <div className="flex items-center justify-between gap-2 border-b border-outline-soft bg-panel-subtle/50 p-3 sm:p-6">
            <h3 ref={listHeading} tabIndex={-1} className="text-lg font-bold text-content-heading">Unified Catalog List</h3>
            <span className="text-xs font-bold text-content-hint bg-panel-pressed px-3 py-1 rounded-full">
              {filteredInventory.length} Items Listed
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse lg:table-auto">
              <thead>
                <tr className="bg-panel-subtle text-content-hint text-xs font-semibold uppercase border-b border-outline-soft">
                  <th className="hidden p-4 lg:table-cell">Code</th>
                  <th className="p-3 lg:p-4">Item description</th>
                  <th className="p-3 text-center lg:p-4">Stock level</th>
                  <th className="hidden p-4 text-right lg:table-cell">Cost Price</th>
                  <th className="hidden p-4 text-right lg:table-cell">Sale Price</th>
                  <th className="hidden p-4 text-right lg:table-cell">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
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
                      className="hover:bg-panel-subtle transition-colors cursor-pointer group"
                    >
                      <td className="hidden p-4 text-sm font-bold text-content-heading group-hover:text-brand-text transition-colors lg:table-cell">{item.itemCode}</td>
                      <td className="break-words px-3 py-2 text-sm font-bold text-content-heading lg:p-4">
                        <div>
                          <button type="button" className="min-h-11 text-left underline" title={`View details for ${item.itemName}`}>{item.itemName}</button>
                          <span className="text-[10px] text-content-hint block uppercase font-bold mt-0.5 tracking-wider">{item.category}</span>
                        </div>
                      </td>
                      <td className="break-words px-2 py-2 text-center lg:p-4">
                        {isService ? (
                          <span className="text-xs font-bold text-content-copy">Service</span>
                        ) : (
                          <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-black ${
                            item.stock === 0 || lowStock ? 'bg-danger-tint text-danger-text-deep' : 'bg-panel-raised text-content-heading'
                          }`}>
                            {item.stock} {item.stock === 1 ? 'unit' : 'units'}
                          </span>
                        )}
                        {!isService && <p className="mt-1 text-xs text-content-copy">
                           {item.inventoryRetired ? 'Retired — held'
                             : item.stock === 0 ? 'Out of stock'
                             : liveLots || item.inventoryLotVersion === 1 ? 'On hand · see Stock alerts for dispensable stock'
                             : lowStock ? 'Low stock' : item.threshold > 0 ? 'Above reorder threshold' : 'No reorder threshold'}
                          <br />{item.expiryDate ? `Expiry: ${item.expiryDate}` : 'Expiry not recorded'}
                        </p>}
                      </td>
                      <td className="hidden p-4 text-sm text-content-heading text-right font-medium lg:table-cell">
                        PHP {item.buyingPrice.toFixed(2)}
                      </td>
                      <td className="hidden p-4 text-sm text-content-title text-right font-bold lg:table-cell">
                        PHP {item.sellingPrice.toFixed(2)}
                      </td>
                      <td className="hidden p-4 text-sm text-right font-bold text-success-icon lg:table-cell">
                        {isService ? 'N/A' : `${marginPct.toFixed(0)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
