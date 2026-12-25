"use client";

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { Consultation, ConsultationChange, ConsultationDraft, InventoryItem, PatientRecord, TreatmentLine } from '@/types';
import {
  CONSULTATION_TYPES,
  MAX_STOCK_LINES,
  consultationOccurredAt,
  ClinicVisitTimeError,
  consultationValidationError,
  isStockTreatment,
  toLocalDateTimeValue
} from '@/lib/consultation-values';
import { canAutoPostVisitCharge, quoteVisitBilling } from '@/lib/visit-billing-values';
import { formatBillingAmount } from '@/lib/billing-values';
import { ConsultationActions } from '@/components/ConsultationActions';
import { CatalogLoadMore } from '@/components/CatalogLoadMore';
import type { PageStatus } from '@/lib/useClinicPages';

const newLineId = () => `TRT-${crypto.randomUUID()}`;
const MAX_LINE_QUANTITY = 10_000;
const suggestedCategory = (type: string): InventoryItem['category'] =>
  type === 'Grooming' ? 'Grooming' : ['Vaccination', 'Deworming'].includes(type) ? 'Medicine' : 'Service';

export const VisitRecorder = ({
  patient,
  inventory,
  canEdit,
  staffUid,
  staffName,
  appointmentId = null,
  initialOccurredAt,
  useClinicClock = false,
  catalogPageStatus,
  onLoadCatalog,
  onDirtyChange,
  onSave,
  onClose,
  triggerToast
}: {
  patient: PatientRecord;
  inventory: InventoryItem[];
  canEdit: boolean;
  staffUid: string;
  staffName: string;
  appointmentId?: string | null;
  initialOccurredAt?: string;
  useClinicClock?: boolean;
  catalogPageStatus?: PageStatus;
  onLoadCatalog?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (draft: ConsultationDraft) => Promise<boolean>;
  onClose: (saved?: boolean) => void;
  triggerToast: (msg: string) => void;
}) => {
  const startsWithClinicTime = useClinicClock && !appointmentId && initialOccurredAt === undefined;
  const [initial] = useState(() => ({
    useClinicTime: startsWithClinicTime,
    occurredAt: startsWithClinicTime ? '' : toLocalDateTimeValue(initialOccurredAt)
  }));
  const [useClinicTime, setUseClinicTime] = useState(initial.useClinicTime);
  const [occurredAt, setOccurredAt] = useState(initial.occurredAt);
  const [type, setType] = useState<string>('Consultation');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<TreatmentLine[]>([]);
  const [deferBilling, setDeferBilling] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expandedLine, setExpandedLine] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const operationId = useRef<string | null>(null);
  const submitted = useRef<{ key: string; draft: ConsultationDraft } | null>(null);
  const dirty = notes.trim() !== '' || lines.length > 0 || type !== 'Consultation' || deferBilling
    || useClinicTime !== initial.useClinicTime
    || occurredAt !== initial.occurredAt;

  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const stockLineCount = lines.filter(isStockTreatment).length;
  const recommendedCategory = suggestedCategory(type);
  const recommended = inventory.filter(item => item.category === recommendedCategory);
  const otherItems = inventory.filter(item => item.category !== recommendedCategory);
  const billingPreview = useMemo(() => {
    try { return { quote: quoteVisitBilling(lines) }; }
    catch (error) { return { error: (error as Error).message }; }
  }, [lines]);
  const legacyBalance = patient.legacyBillingBalance === undefined ? patient.balance : patient.legacyBillingBalance;
  const postsOnSave = canAutoPostVisitCharge(patient.billing, legacyBalance,
    useClinicTime ? Infinity : Date.parse(occurredAt), billingPreview.quote?.amountMinor, stockLineCount);
  const billingPending = deferBilling || !postsOnSave;
  const quantitiesValid = lines.every(line => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_LINE_QUANTITY) return false;
    if (!isStockTreatment(line)) return true;
    const item = inventory.find(entry => entry.itemCode === line.itemCode);
    return !item || line.quantity <= item.stock;
  });
  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'this device';
  const visitTimeLabel = useClinicTime ? 'Clinic time when saved' : Number.isFinite(Date.parse(occurredAt))
    ? `${new Date(occurredAt).toLocaleString()} (${deviceTimeZone})`
    : 'Visit time not set';
  const chargeEffect = !quantitiesValid
    ? 'Check the line quantities before saving'
    : billingPreview.error
      ? 'Check the line prices before saving'
      : !billingPreview.quote
        ? 'No charge'
        : billingPending
          ? 'Needs billing review after saving'
          : `Will post ${formatBillingAmount(billingPreview.quote.amountMinor)}`;
  const stockEffect = !quantitiesValid && stockLineCount > 0
    ? 'Stock changes wait for valid quantities'
    : stockLineCount === 0
      ? 'No stock changes'
      : `${stockLineCount} stock item${stockLineCount === 1 ? '' : 's'} will be dispensed exactly once when saved`;
  const itemOption = (item: InventoryItem) => (
    <option key={item.itemCode} value={item.itemCode}>
      {item.itemName} · {item.category}{isStockTreatment(item) ? ` · ${item.stock} ${item.inventoryLotVersion === 1 ? 'on hand' : 'left'}` : ''}
    </option>
  );

  const addItem = (itemCode: string) => {
    const item = inventory.find(entry => entry.itemCode === itemCode);
    if (!item) return;
    const existing = lines.find(line => line.itemCode === item.itemCode);
    const nextQuantity = existing && Number.isSafeInteger(existing.quantity) ? existing.quantity + 1 : 1;
    if (isStockTreatment(item) && nextQuantity > item.stock) {
      setError(`Only ${item.stock} ${item.itemName} left in stock.`);
      return;
    }
    if (!existing && isStockTreatment(item) && stockLineCount >= MAX_STOCK_LINES) {
      setError(`Apply at most ${MAX_STOCK_LINES} stock items per treatment record.`);
      return;
    }
    setLines(previous => existing
      ? previous.map(line => line.itemCode === existing.itemCode ? { ...line, quantity: nextQuantity } : line)
      : [...previous, {
        id: newLineId(),
        itemCode: item.itemCode,
        itemName: item.itemName,
        category: item.category,
        quantity: 1,
        unitPrice: item.sellingPrice,
        dose: '',
        notes: ''
      }]);
    setError('');
  };

  const updateQuantity = (id: string, value: string) => {
    const quantity = Number(value);
    const line = lines.find(entry => entry.id === id);
    setLines(previous => previous.map(entry => entry.id === id ? { ...entry, quantity } : entry));
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError('Use a whole positive quantity.');
      return;
    }
    if (quantity > MAX_LINE_QUANTITY) {
      setError(`Use at most ${MAX_LINE_QUANTITY.toLocaleString('en-US')} per line.`);
      return;
    }
    if (line && isStockTreatment(line)) {
      const item = inventory.find(entry => entry.itemCode === line.itemCode);
      if (item && quantity > item.stock) {
        setError(`Only ${item.stock} ${item.itemName} left in stock.`);
        return;
      }
    }
    setError('');
  };

  const updateLine = (id: string, patch: Partial<TreatmentLine>) => {
    setLines(previous => previous.map(line => line.id === id ? { ...line, ...patch } : line));
    setError('');
  };

  const removeLine = (id: string) => {
    setLines(previous => previous.filter(line => line.id !== id));
    if (expandedLine === id) setExpandedLine(null);
    setError('');
  };

  const handleSave = async () => {
    if (!canEdit || saving.current) return;
    const visitTime = new Date(occurredAt);
    const intent: ConsultationDraft = {
      operationId: operationId.current ??= crypto.randomUUID(),
      deferBilling,
      ...(useClinicTime ? { useClinicTime } : {}),
      patientId: patient.id,
      occurredAt: Number.isFinite(visitTime.getTime()) ? visitTime.toISOString() : '',
      type,
      notes: notes.trim(),
      appointmentId,
      treatments: lines,
      staffUid,
      staffName
    };
    const key = JSON.stringify(intent);
    const draft = submitted.current?.key === key ? submitted.current.draft : { ...intent, deferBilling: billingPending };
    const invalid = consultationValidationError(draft, inventory, true, useClinicClock ? null : undefined) || billingPreview.error;
    if (invalid) {
      setError(invalid);
      if (/visit date and time|visit time|visit type|future|supported range/i.test(invalid)) {
        setDetailsOpen(true);
      }
      return;
    }
    saving.current = true;
    submitted.current = { key, draft };
    setIsSaving(true);
    setError('');
    try {
      const saved = await onSave(draft);
      if (!saved) return;
      onClose(true);
      triggerToast(draft.treatments.some(isStockTreatment)
        ? 'Treatment record saved. Stock moves were applied once.'
        : 'Treatment record saved. No stock changed.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The treatment record was not saved.');
      if (saveError instanceof ClinicVisitTimeError) setDetailsOpen(true);
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
        <fieldset disabled={isSaving || !canEdit} className="min-w-0 rounded-xl border border-brand-stroke bg-brand-wash/40 p-4 space-y-4">
          <legend className="sr-only">Record visit details</legend>
          {appointmentId && (
            <p className="rounded-lg border border-brand-stroke bg-panel px-3 py-2 text-[11px] font-semibold text-brand-text-max">
              Linked to the completed appointment visit at {visitTimeLabel}. Saving creates a separate treatment record; it does not change the appointment.
            </p>
          )}

          <div className="rounded-lg border border-outline-soft bg-panel p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-content-heading">
                  {patient.name}
                  <span className="ml-1 font-medium text-content-hint">· {patient.ownerName}</span>
                </p>
                <p className="mt-0.5 text-[11px] text-content-hint">
                  {type} · {visitTimeLabel} · {staffName || 'Signed-in staff'}
                </p>
              </div>
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen(open => !open)}
                className="vc-btn vc-btn-sm shrink-0"
              >
                {detailsOpen ? 'Hide visit details' : 'Edit visit details'}
              </button>
            </div>
            {detailsOpen && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="vc-label">
                  Actual visit time
                  <input
                    type="datetime-local"
                    value={occurredAt}
                    max={useClinicClock ? undefined : toLocalDateTimeValue()}
                    onChange={event => {
                      setOccurredAt(event.target.value);
                      setUseClinicTime(false);
                    }}
                    className="vc-input"
                  />
                  {useClinicTime
                    ? <span className="text-xs text-content-hint">Leave unchanged to use clinic time when saved.</span>
                    : <span className="text-xs text-content-hint">Entered in this device’s timezone ({deviceTimeZone}).</span>}
                </label>
                <label className="vc-label">
                  Visit type
                  <select value={type} onChange={event => setType(event.target.value)} className="vc-input">
                    {CONSULTATION_TYPES.map(option => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
                <div className="vc-label">
                  Recorded by
                  <div className="flex min-h-[38px] items-center rounded-[9px] border border-outline-soft bg-panel-raised px-3 text-xs font-bold text-content-secondary">
                    {staffName || 'Signed-in staff'}
                  </div>
                </div>
              </div>
            )}
          </div>

          <label className="vc-label">
            Clinical notes
            <textarea
              id="dossier-visit-notes"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              maxLength={5000}
              className="vc-input min-h-[120px] resize-y"
              placeholder="Findings, diagnosis and follow-up instructions. Notes-only visits are allowed. Do not use AI output as a clinical decision."
            />
          </label>

          <div className="rounded-lg border border-outline-soft bg-panel p-3 space-y-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-content-faint">Items &amp; services · Optional</p>
              <p className="mt-1 text-xs text-content-hint">Choosing an item adds it at quantity one. Visit type suggests items from the loaded catalog; load more without losing this draft.</p>
            </div>
            <label className="vc-label">
              Add item or service
              <select
                aria-label="Add item or service"
                value=""
                onChange={event => {
                  if (event.target.value) addItem(event.target.value);
                }}
                className="vc-input"
              >
                <option value="">Choose medicine, supply or service…</option>
                {!!recommended.length && <optgroup label={`Suggested for ${type}`}>{recommended.map(itemOption)}</optgroup>}
                {!!otherItems.length && <optgroup label={recommended.length ? 'Other loaded catalog items' : 'Loaded catalog items'}>{otherItems.map(itemOption)}</optgroup>}
              </select>
            </label>
            <CatalogLoadMore status={catalogPageStatus} onLoad={onLoadCatalog} />

            {lines.length === 0 ? (
              <p className="text-xs text-content-hint">No items added. Notes-only visits are allowed.</p>
            ) : (
              <ul className="space-y-2">
                {lines.map(line => {
                  const item = inventory.find(entry => entry.itemCode === line.itemCode);
                  const stockLine = isStockTreatment(line);
                  const quantityValid = Number.isSafeInteger(line.quantity) && line.quantity >= 1 && line.quantity <= MAX_LINE_QUANTITY
                    && (!stockLine || !item || line.quantity <= item.stock);
                  const unitMinor = Number.isFinite(line.unitPrice) ? Math.round(line.unitPrice * 100) : NaN;
                  const totalMinor = unitMinor * line.quantity;
                  const expanded = expandedLine === line.id;
                  return (
                    <li key={line.id} className="space-y-2 rounded-lg border border-outline-soft bg-panel-subtle/60 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-content-heading break-words">
                            {line.itemName}
                            <span className="ml-2 font-medium text-content-hint">{line.category}</span>
                          </p>
                           <p className="mt-0.5 text-[11px] text-content-hint">
                             {!stockLine
                               ? 'No stock change'
                               : quantityValid && item?.inventoryLotVersion === 1
                                 ? `${item.stock} on hand · eligible lots checked on save`
                                 : quantityValid
                                ? `${item?.stock ?? 'Unknown'} left · ${line.quantity} dispensed when saved`
                                : `${item?.stock ?? 'Unknown'} left · adjust the quantity to dispense`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLine(line.id)}
                          className="text-content-faint hover:text-danger-icon"
                          aria-label={`Remove ${line.itemName}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <label className="vc-label text-[11px]">
                          Quantity
                          <input
                            aria-label={`Quantity for ${line.itemName}`}
                            type="number"
                            min={1}
                            step={1}
                            value={line.quantity}
                            onChange={event => updateQuantity(line.id, event.target.value)}
                            className="vc-input"
                          />
                        </label>
                        <div className="text-[11px] font-bold text-content-hint">
                          Price
                          <p className="mt-1 text-xs font-semibold text-content-copy">
                            {line.noCharge
                              ? 'No charge'
                              : Number.isFinite(unitMinor) && Number.isFinite(totalMinor) && totalMinor >= 0
                                ? `${formatBillingAmount(unitMinor)} each · ${formatBillingAmount(totalMinor)} total`
                                : 'Check the quantity or price'}
                          </p>
                        </div>
                        <div className="text-[11px] font-bold text-content-hint">
                          Stock effect
                          <p className="mt-1 text-xs font-semibold text-content-copy">
                            {!stockLine ? 'No change' : quantityValid ? `${line.quantity} will be dispensed` : 'Not dispensed until the quantity is valid'}
                          </p>
                        </div>
                      </div>

                      {line.category === 'Medicine' && (
                        <label className="vc-label text-[11px]">
                          Medicine instructions
                          <input
                            aria-label={`Instructions for ${line.itemName}`}
                            type="text"
                            maxLength={200}
                            value={line.dose}
                            onChange={event => updateLine(line.id, { dose: event.target.value })}
                            className="vc-input"
                            placeholder="e.g. 0.5 mL once daily"
                          />
                        </label>
                      )}

                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedLine(expanded ? null : line.id)}
                        className="vc-btn vc-btn-sm"
                      >
                        More options for {line.itemName}
                      </button>
                      {expanded && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <label className="vc-label text-[11px]">
                            Line note
                            <input
                              aria-label={`Note for ${line.itemName}`}
                              type="text"
                              maxLength={500}
                              value={line.notes}
                              onChange={event => updateLine(line.id, { notes: event.target.value })}
                              className="vc-input"
                              placeholder="Optional detail for this line"
                            />
                          </label>
                          {line.unitPrice !== 0 && (
                            <label className="flex items-center gap-2 self-end pb-2 text-xs text-content-copy">
                              <input
                                type="checkbox"
                                aria-label={`No charge for ${line.itemName}`}
                                checked={line.noCharge === true}
                                onChange={event => updateLine(line.id, { noCharge: event.currentTarget.checked })}
                              />
                              No charge for this line
                            </label>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {billingPreview.error && <p className="text-xs text-danger-text">{billingPreview.error}</p>}
            {billingPreview.quote && quantitiesValid && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-content-copy">
                  {billingPending ? 'Needs billing review after saving' : 'Will post on save'}: {formatBillingAmount(billingPreview.quote.amountMinor)}.
                  {billingPending && (stockLineCount === 2
                    ? ' Save both stock updates now and review billing from the saved visit.'
                    : ' You can review the charge after saving the visit.')}
                </p>
                {postsOnSave && (
                  <label className="flex items-center gap-2 text-xs text-content-copy">
                    <input type="checkbox" aria-label="Review billing later" checked={deferBilling} onChange={event => setDeferBilling(event.target.checked)} />
                    Review billing later
                  </label>
                )}
              </div>
            )}
          </div>

          {error && <p role="alert" className="text-xs font-bold text-danger-text bg-danger-wash border border-danger-stroke rounded-lg px-3 py-2">{error}</p>}

          <div className="flex flex-col gap-3 border-t border-hairline pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p aria-live="polite" className="text-xs font-semibold text-content-copy">
              <span className={billingPreview.error || !quantitiesValid ? 'text-danger-text' : billingPending ? 'text-warning-text' : 'text-brand-text-max'}>
                {chargeEffect}
              </span>
              {' · '}
              {stockEffect}.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={isSaving} className="vc-btn" onClick={() => {
                if (dirty && !window.confirm('Discard this unsaved visit? The clinical notes and items will be lost.')) return;
                onClose();
              }}>Cancel</button>
              <button type="button" onClick={handleSave} disabled={isSaving} className="vc-btn vc-btn-primary">
                {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Save visit
              </button>
            </div>
          </div>
        </fieldset>
  );
};

export function visitLabel(entry: Consultation) {
  return (entry.treatments?.[0]?.itemName || entry.type)
    + (entry.treatments && entry.treatments.length > 1 ? ` + ${entry.treatments.length - 1} more` : '');
}

export function visitDateLabel(entry: Consultation) {
  const occurredAt = consultationOccurredAt(entry);
  return occurredAt ? new Date(occurredAt).toLocaleString() : entry.date?.trim() || 'Date not recorded';
}

export function VisitHistoryCard({ entry, patient, id, billingReversed, onChangeVisit, onReviewBilling, onOpenBilling, onReturnStock, onOpenPrescription }: {
  entry: Consultation;
  patient: PatientRecord;
  id: string;
  billingReversed?: boolean;
  onChangeVisit?: (visit: Consultation, change: ConsultationChange) => Promise<boolean>;
  onReviewBilling: () => void;
  onOpenBilling?: () => void;
  onReturnStock?: (visit: Consultation) => Promise<boolean>;
  onOpenPrescription?: (visit: Consultation) => void;
}) {
  return (
          <article id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="rounded-xl border border-outline-soft bg-panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 id={`${id}-title`} className="text-sm font-bold text-content-title break-words">{visitLabel(entry)}</h4>
                <p className="text-[11px] text-content-hint mt-0.5">
                  {!!entry.treatments?.length && `Visit type: ${entry.type} · `}
                  {visitDateLabel(entry)}
                  {entry.staffName ? ` · ${entry.staffName}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {entry.appointmentId && (
                  <span className="rounded-md border border-outline-soft bg-panel-subtle px-2 py-0.5 text-[10px] font-bold text-content-secondary">
                    Appointment linked
                  </span>
                )}
                {entry.modifiedAt && <span className="vc-badge vc-badge-amber">Modified</span>}
                {billingReversed && <span className="vc-badge vc-badge-blue">Reversed</span>}
                <span className={`vc-badge ${entry.status === 'Completed' ? 'vc-badge-teal' : 'vc-badge-amber'}`}>
                  {entry.status}
                </span>
              </div>
            </div>
            {entry.notes && <p className="mt-2 text-xs leading-relaxed text-content-copy whitespace-pre-wrap">{entry.notes}</p>}
            {entry.treatments && entry.treatments.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {entry.treatments.map(line => (
                  <li key={line.id} className="min-w-0 break-words rounded-md bg-panel-subtle border border-outline-soft px-2 py-1 text-[11px] font-semibold text-content-copy">
                    {line.itemName} × {line.quantity}
                    {line.dose ? ` · ${line.dose}` : ''}
                    {line.notes ? ` · ${line.notes}` : ''}
                    {line.noCharge ? ' · No charge' : ''}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[10px] text-content-faint">
              {entry.recordedAt
                ? `Recorded ${new Date(entry.recordedAt).toLocaleString()}`
                : 'Entry time is available in the audit trail.'}
            </p>
            {entry.correctionReason && <p className="mt-1 text-xs text-content-hint">Correction: {entry.correctionReason}</p>}
              <ConsultationActions visit={entry} patient={patient} onChangeVisit={onChangeVisit} onReviewBilling={onReviewBilling} onOpenBilling={onOpenBilling} onReturnStock={onReturnStock} />
            {onOpenPrescription && (
              <div className="mt-2 flex flex-wrap gap-2 print:hidden">
                <button type="button" className="vc-btn vc-btn-sm" onClick={() => onOpenPrescription(entry)}>
                  Print / Export Rx
                </button>
              </div>
            )}
          </article>
  );
}
