export type GeminiPart = 
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

export type GeminiPayload = {
  contents: { parts: GeminiPart[] }[];
  generationConfig?: {
    responseMimeType: string;
    responseSchema: Record<string, unknown>;
  };
};

export type InventoryItem = {
  revision?: number;
  inventoryLotVersion?: number;
  inventoryRetired?: true;
  billingStockEntryId?: string;
  itemCode: string;
  itemName: string;
  category: 'Medicine' | 'Supplies' | 'Service' | 'Grooming';
  stock: number;
  buyingPrice: number;
  sellingPrice: number;
  threshold: number;
  /** Earliest recorded expiry among stocked units, Manila calendar date (YYYY-MM-DD). */
  expiryDate?: string;
};

export type LabResult = {
  id: string;
  date: string;
  testName: string;
  findings?: string;
  /** Legacy data URL, external URL, or R2 object key. See `lib/imageStore.ts`. */
  imageUrl?: string;
  metrics?: Record<string, string>;
  /** Verified non-diagnostic readout summary for this specific printout. */
  aiSummary?: string;
  aiSource?: 'deepseek' | 'other-byok' | 'demo';
  aiReviewed?: boolean;
  aiFlaggedCount?: number;
};

export type PatientBillableItem = {
  id: string;
  itemCode: string;
  itemName: string;
  category: 'Medicine' | 'Supplies' | 'Service' | 'Grooming';
  quantity: number;
  unitPrice: number;
  total: number;
  date: string;
};

export type ClinicalAlertCategory = 'allergy' | 'temperament' | 'medical';

export type ClinicalAlert = {
  id: string;
  category: ClinicalAlertCategory;
  text: string;
};

export type PatientRecord = {
  revision?: number;
  dischargedAt?: string;
  id: string;
  name: string;
  species: string;
  breed: string;
  gender: 'Male' | 'Female' | 'Unknown';
  /** ISO calendar date (YYYY-MM-DD), optional. */
  birthDate?: string;
  /** True when birthDate was estimated from an approximate age. */
  birthDateEstimated?: boolean;
  /** Prominent clinical safety alerts (allergies, temperament, chronic conditions). */
  clinicalAlerts?: ClinicalAlert[];
  ownerName: string;
  ownerContact: string;
  ownerEmail?: string;
  ownerAddress?: string;
  weight: number;
  admissionTypes: string[];
  reason: string;
  status: 'Waiting' | 'In Treatment' | 'Confined' | 'Ready for Pickup' | 'Discharged';
  attendingVetId?: string;
  attendingVetName?: string;
  balance: number;
  billing?: import('@/lib/billing-values').BillingState;
  /** Raw legacy numeric amount, or null when the cloud record needs manual review. */
  legacyBillingBalance?: number | null;
  /** Legacy data URL, external URL, or R2 object key. See `lib/imageStore.ts`. */
  pictures?: string[];
  /** Legacy data URL, external URL, or R2 object key. See `lib/imageStore.ts`. */
  profilePicture?: string;
  labResults?: LabResult[];
  tags?: string[];
  notes?: string;
  aiLabSummary?: string;
  billableItems?: PatientBillableItem[];
};

/** One structured treatment/service line recorded during a visit. */
export type TreatmentLine = {
  id: string;
  itemCode: string;
  itemName: string;
  category: InventoryItem['category'];
  quantity: number;
  unitPrice: number;
  dose: string;
  notes: string;
  noCharge?: boolean;
};

export type VisitChargeLine = Pick<TreatmentLine, 'itemCode' | 'itemName' | 'category' | 'quantity'> & {
  unitPriceMinor: number;
};
export type VisitChargeSnapshot = { amountMinor: number; lines: VisitChargeLine[] };
export type VisitBilling = VisitChargeSnapshot & (
  | { status: 'pending' | 'posted' }
  | { status: 'waived'; reason: string }
);

/** Bounded stock invariant checked by Firestore rules, one entry per stocked item. */
export type ConsultationStockMove = {
  itemCode: string;
  quantity: number;
};

export type Consultation = {
  revision?: number;
  id: string;
  /** Legacy display date. New records also store the precise `occurredAt`. */
  date: string;
  client: string;
  patient: string;
  type: string;
  status: 'Draft' | 'Completed';
  notes: string;
  /** Structured, day-end-friendly clinical activity fields. */
  patientId?: string;
  appointmentId?: string | null;
  /** Actual visit time as a UTC ISO string, separate from the entry/audit time. */
  occurredAt?: string;
  /** UTC sort key for history; null means the legacy visit date is unknown. */
  historySortAt?: string | null;
  /** Server-recorded entry time as a UTC ISO string. */
  recordedAt?: string;
  staffUid?: string;
  staffName?: string;
  treatments?: TreatmentLine[];
  stockMoves?: ConsultationStockMove[];
  stockReturnedAt?: string;
  visitBilling?: VisitBilling;
  modifiedAt?: string;
  correctionReason?: string;
};

export type ConsultationDraft = {
  operationId?: string;
  deferBilling?: boolean;
  useClinicTime?: boolean;
  patientId: string;
  occurredAt: string;
  type: string;
  notes: string;
  appointmentId?: string | null;
  treatments: TreatmentLine[];
  staffUid: string;
  staffName: string;
};

export type ConsultationChange =
  | { kind: 'post-charge'; expectedPatientRevision: number }
  | { kind: 'waive-charge'; reason: string }
  | { kind: 'correct'; type: string; notes: string; reason: string };

export type AppointmentType = 'Checkup' | 'Vaccination' | 'Deworming' | 'Grooming' | 'Surgery' | 'Follow-up';
export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled' | 'no-show';
export type FollowUpContact = { dueAt: string; contactedAt: string; contactedBy: string };
/** UI timestamps are UTC ISO strings; Firestore stores real timestamps. */
export type Appointment = {
  id: string;
  revision: number;
  patientId: string;
  patientName: string;
  ownerName: string;
  ownerContact: string;
  ownerEmail: string;
  type: AppointmentType;
  status: AppointmentStatus;
  dueAt: string;
  durationMinutes: number;
  notes: string;
  occurredAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
  followUpContact?: FollowUpContact;
};
export type AppointmentDraft = Pick<Appointment,
  'patientId' | 'type' | 'status' | 'dueAt' | 'durationMinutes' | 'notes' | 'occurredAt'>;

export type ClinicRole = 'owner' | 'member';

export type ClinicSessionUser = {
  uid: string;
  email: string;
  displayName: string;
  isDemo?: boolean;
};

export type ClinicMembership = {
  clinicId: string;
  clinicName: string;
  role: ClinicRole;
};

export type ClinicLetterhead = {
  address: string;
  phone: string;
  email: string;
  /** Optional bounded raster data URL (PNG/WebP/JPEG) for clinic logo on printed docs. */
  logoDataUrl?: string;
};

export type UserAccountProfile = {
  displayName?: string;
  prcLicense?: string;
  ptrNumber?: string;
  tinNumber?: string;
  s2Number?: string;
  signatureDataUrl?: string | null;
};

export type ClinicMember = {
  uid: string;
  email: string;
  displayName: string;
  role: ClinicRole;
};

export type ClinicInvitation = {
  id: string;
  clinicId: string;
  clinicName: string;
  email: string;
  role: 'member' | 'editor' | 'viewer';
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
  createdByEmail: string;
  expiresAt?: { toMillis: () => number };
};

export type StaffKind = 'veterinarian' | 'employee';
export type PayBasis = 'daily' | 'monthly';

export type StaffMember = {
  id: string;
  revision?: number;
  name: string;
  kind: StaffKind;
  position: string;
  email?: string;
  phone?: string;
  active: boolean;
  hiredAt?: string;
  notes?: string;
  prcLicense?: string;
  ptrNumber?: string;
  tinNumber?: string;
  s2Number?: string;
};

/** Pay rates live in a separate collection from the staff roster. */
export type StaffPayProfile = {
  revision?: number;
  payBasis: PayBasis;
  rate: number;
};

/** Frozen when a payout limit is approved. Stored in an owner-only document. */
export type PayrollCompensation = {
  baseMinor: number;
  payBasis?: PayBasis;
  rate?: number;
  approvedMinor?: number;
  advanceDeductionMinor?: number;
  confirmationId?: string;
};

export type PayrollPeriod = {
  id: string;
  revision?: number;
  startDate: string;
  endDate: string;
  status: 'open' | 'closed';
  createdAt?: { toMillis: () => number } | null;
  closedAt?: { toMillis: () => number } | null;
};

export type PayrollEntryType = 'advance' | 'repayment' | 'payout' | 'adjustment' | 'payout-reversal' | 'advance-reconciliation';

/** Append-only payroll ledger entry. `hash` covers the entry plus `prevHash`,
 *  so any later edit or deletion breaks verification of every following entry. */
export type PayrollEntry = {
  id: string;
  seq: number;
  type: PayrollEntryType;
  direction: 'in' | 'out';
  staffId: string;
  staffName: string;
  amount: number;
  periodId?: string;
  note?: string;
  createdBy: string;
  createdAt?: { toMillis: () => number } | null;
  prevHash: string;
  hash: string;
  advanceDeductionMinor?: number;
  reversesEntryId?: string;
  closedPeriodCorrection?: boolean;
  advanceAllocations?: { advanceId: string; minor: number }[];
};
