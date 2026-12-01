import type { Consultation, ConsultationChange, ConsultationDraft, InventoryItem, PatientRecord, TreatmentLine } from '@/types';

export const CONSULTATION_TYPES = [
  'Consultation',
  'Vaccination',
  'Deworming',
  'Surgery',
  'Grooming',
  'Follow-up',
  'Laboratory'
] as const;

export const MAX_TREATMENT_LINES = 12;
export const MAX_STOCK_LINES = 2;

const STOCK_CATEGORIES: InventoryItem['category'][] = ['Medicine', 'Supplies'];

export class ClinicVisitTimeError extends Error {
  constructor() {
    super('The visit time is ahead of the clinic clock. Check this device’s date and time, or enter an earlier Actual visit time and save again.');
  }
}

export const isStockTreatment = (line: Pick<TreatmentLine, 'category'>) =>
  STOCK_CATEGORIES.includes(line.category);

export function consultationChangeError(visit: Pick<Consultation, 'type' | 'notes' | 'patientId' | 'status' | 'visitBilling'>, change: ConsultationChange): string {
  if (!visit.patientId || visit.status !== 'Completed') return 'Open a completed treatment record to make a change.';
  if (change.kind === 'correct') {
    if (change.type !== visit.type && !CONSULTATION_TYPES.some(type => type === change.type)) return 'Choose a valid visit type.';
    if (change.notes.length > 5000) return 'Clinical notes must be 5000 characters or fewer.';
    if (change.type === visit.type && change.notes.trim() === visit.notes) return 'Change the visit type or clinical notes before saving.';
  } else if (visit.visitBilling?.status !== 'pending') {
    return 'This visit no longer has a pending charge.';
  }
  if (change.kind !== 'post-charge' && (!change.reason.trim() || change.reason.length > 500)) {
    return 'Enter a reason (up to 500 characters).';
  }
  return '';
}

/** Value for a `datetime-local` input in the device's local timezone. */
export function toLocalDateTimeValue(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function consultationOccurredAt(consultation: Consultation): string {
  if (consultation.occurredAt && Number.isFinite(Date.parse(consultation.occurredAt))) {
    return new Date(consultation.occurredAt).toISOString();
  }
  return '';
}

export function legacyConsultationSortDate(value: string): Date | null {
  const text = value.trim();
  const calendarDate = (year: number, month: number, day: number): Date | null => {
    if (year < 1000 || year > 9999) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
      && date.getUTCDate() === day ? date : null;
  };
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = /^(\d{1,2})([/. -])(\d{1,2})\2(\d{4})$/.exec(text);
  if (!numeric) return null;
  const first = Number(numeric[1]), second = Number(numeric[3]), year = Number(numeric[4]);
  const monthFirst = calendarDate(year, first, second);
  const dayFirst = calendarDate(year, second, first);
  if (monthFirst && dayFirst && first !== second) return null;
  return monthFirst ?? dayFirst;
}

/** Explicitly unknown legacy dates remain unknown after the backfill. */
export function consultationTime(consultation: Consultation): number | null {
  if (consultation.historySortAt === null) return null;
  const precise = Date.parse(consultation.historySortAt ?? consultation.occurredAt ?? '');
  if (Number.isFinite(precise)) return precise;
  return legacyConsultationSortDate(consultation.date || '')?.getTime() ?? null;
}

export function compareConsultationHistory(a: Consultation, b: Consultation): number {
  const first = consultationTime(a) ?? -Infinity;
  const second = consultationTime(b) ?? -Infinity;
  if (first !== second) return second - first;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

const patientNameKey = (name: string) => name.trim().toLowerCase();

export function indexPatientNames(patients: readonly Pick<PatientRecord, 'id' | 'name'>[]) {
  const names = new Map<string, string | null>();
  for (const patient of patients) {
    const name = patientNameKey(patient.name);
    if (!name) continue;
    names.set(name, names.has(name) && names.get(name) !== patient.id ? null : patient.id);
  }
  return names;
}

export function canAttributeLegacyConsultations(patient: PatientRecord, names?: ReadonlyMap<string, string | null>) {
  return names?.get(patientNameKey(patient.name)) === patient.id;
}

export function consultationAttribution(
  consultation: Consultation, patient: PatientRecord, patientNames?: ReadonlyMap<string, string | null>,
) {
  if (consultation.patientId?.trim()) return consultation.patientId === patient.id ? 'linked' : 'other';
  const name = patientNameKey(patient.name);
  if (!name || patientNameKey(consultation.patient) !== name) return 'other';
  return consultation.patientId == null && canAttributeLegacyConsultations(patient, patientNames) ? 'legacy' : 'uncertain';
}

/**
 * Pure validation shared by the demo flow, the cloud action and the UI.
 * Stock lines must be present in the loaded inventory before anything is saved.
 */
export function consultationValidationError(
  draft: ConsultationDraft,
  inventory: InventoryItem[],
  checkStock = true,
  latestVisitTime: number | null = Date.now() + 5_000,
): string {
  if (!draft.patientId) return 'Choose a patient before recording a treatment.';
  if (!draft.staffUid || !draft.staffName.trim()) return 'Sign in before recording a treatment.';

  if (!draft.useClinicTime || draft.appointmentId) {
    const when = Date.parse(draft.occurredAt);
    if (!Number.isFinite(when)) return 'Enter a valid visit date and time.';
    if (latestVisitTime !== null && when > latestVisitTime) return 'The visit time cannot be in the future.';
    const year = new Date(when).getUTCFullYear();
    if (year < 2000 || year > 2100) return 'The visit time is outside the supported range.';
  }

  if (!CONSULTATION_TYPES.includes(draft.type as typeof CONSULTATION_TYPES[number])) {
    return 'Choose a valid visit type.';
  }
  if (draft.notes.length > 5000) return 'Clinical notes must be 5000 characters or fewer.';
  if (draft.treatments.length > MAX_TREATMENT_LINES) {
    return `Add at most ${MAX_TREATMENT_LINES} treatment lines.`;
  }

  const stockLines = draft.treatments.filter(isStockTreatment);
  if (stockLines.length > MAX_STOCK_LINES) {
    return `Apply at most ${MAX_STOCK_LINES} stock items per treatment record.`;
  }

  const seen = new Set<string>();
  for (const line of draft.treatments) {
    if (!line.itemCode || !line.itemName.trim()) return 'Each treatment line needs an item.';
    if (line.itemCode.includes('/')) return 'That item code cannot be used.';
    if (seen.has(line.itemCode)) return 'Each item can appear only once per treatment record.';
    seen.add(line.itemCode);

    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 10_000) {
      return 'Use whole positive quantities.';
    }
    if (!line.noCharge && (!Number.isFinite(line.unitPrice) || line.unitPrice < 0)) {
      return `The price for ${line.itemName} is invalid. Reload inventory and retry.`;
    }
    if (line.dose.length > 200) return 'A dose must be 200 characters or fewer.';
    if (line.notes.length > 500) return 'A treatment note must be 500 characters or fewer.';

    if (checkStock && isStockTreatment(line)) {
      const item = inventory.find(entry => entry.itemCode === line.itemCode);
      if (!item) {
        return `${line.itemName} is not loaded. Load the inventory item before recording it.`;
      }
      if (line.quantity > item.stock) {
        return `Only ${item.stock} ${item.itemName} left in stock.`;
      }
    }
  }

  return '';
}

/** Stock decrements that must commit with the consultation, exactly once. */
export function treatmentStockChanges(lines: TreatmentLine[], inventory: InventoryItem[]): InventoryItem[] {
  return lines.filter(isStockTreatment).map(line => {
    const item = inventory.find(entry => entry.itemCode === line.itemCode);
    return item ? { ...item, stock: item.stock - line.quantity } : null;
  }).filter((item): item is InventoryItem => item !== null);
}

/** Demo records are built locally; the cloud action mirrors this shape with Firestore timestamps. */
export function buildConsultationRecord(
  id: string,
  draft: ConsultationDraft,
  patient: PatientRecord,
  recordedAt: string = new Date().toISOString()
): Consultation {
  return {
    id,
    date: new Date(draft.occurredAt).toLocaleDateString(),
    client: patient.ownerName,
    patient: patient.name,
    type: draft.type,
    status: 'Completed',
    notes: draft.notes,
    patientId: patient.id,
    appointmentId: draft.appointmentId || null,
    occurredAt: new Date(draft.occurredAt).toISOString(),
    recordedAt,
    staffUid: draft.staffUid,
    staffName: draft.staffName,
    treatments: draft.treatments.map(line => ({ ...line })),
    stockMoves: draft.treatments.filter(isStockTreatment).map(line => ({
      itemCode: line.itemCode,
      quantity: line.quantity
    }))
  };
}
