"use client";

import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PawPrint, Activity, User, Sparkles, FileSpreadsheet, PlusCircle, X, Stethoscope, Trash2, Download, Loader2, Printer, AlertTriangle, FileText } from 'lucide-react';
import type { Appointment, ClinicLetterhead, InventoryItem, LabResult, PatientRecord, Consultation, ConsultationDraft, ConsultationChange, UserAccountProfile } from '@/types';
import { compressImageFileToBlob, prepareLabImageForAI, PROFILE_IMAGE_OPTIONS, DOCUMENT_IMAGE_OPTIONS } from '@/lib/images';
import { imageStorageConfigured, isDataUrl, isStoredImageKey, resolveStoredImageUrl, uploadPatientImage } from '@/lib/imageStore';
import { initializeFirebase } from '@/lib/firebase';
import { LabPrintoutAIAssist, type LabImagePrepArgs } from '@/components/LabPrintoutAIAssist';
import { StoredImage } from '@/components/StoredImage';
import { exportPatientsPdf } from '@/lib/pdf';
import { patientBalanceDisplay } from '@/lib/end-of-day-values';
import { isClinicInventoryAccessDenied, subscribeClinicPatient } from '@/lib/clinic-pages';
import { compareConsultationHistory } from '@/lib/consultation-values';
import { useDossierConsultations } from '@/lib/useDossierConsultations';
import { useUnsavedDraftGuard } from '@/lib/useUnsavedDraft';
import { normalizeLabPanels } from '@/lib/lab-values';
import { syncSummaryPanelName } from '@/lib/lab-summary';
import { PageControls } from '@/components/PageControls';
import { VisitHistoryCard, VisitRecorder, visitDateLabel, visitLabel } from '@/components/ClinicalActivity';
import { ConsultationActions } from '@/components/ConsultationActions';
import { billingVisitTarget, DossierLabCard, dossierViews, patientDossierHistory, PatientDossierOverview, pendingVisitCharges, unlinkedHistoryNote, type DossierView } from '@/components/PatientDossierActivity';
import { localDate } from '@/lib/appointment-values';
import { WorkspacePatientBilling } from '@/components/PatientBilling';
import { PrescriptionDialog, type PrescriptionVetOption } from '@/components/PrescriptionDialog';
import { DischargeSummaryDialog } from '@/components/DischargeSummaryDialog';
import { BirthDateField, ClinicalAlertBanner, ClinicalAlertEditor } from '@/components/PatientAlertEditor';
import { HouseholdSummaryCard } from '@/components/HouseholdSummaryCard';
import { findHouseholdPatients, formatPetAge, isValidBirthDate, sanitizeClinicalAlerts } from '@/lib/patient-helpers';
import { exportBillingStatementPdf, formatRxDate, printBillingStatementDocument } from '@/lib/documents';
import { ClinicPatientSearch, type ClinicPatientSearchProps } from '@/components/ClinicPatientSearch';
import type { BillingCursor, BillingEntry } from '@/lib/billing';
import type { BillingGateway } from '@/lib/useBilling';
import type { PageStatus } from '@/lib/useClinicPages';
import type { PatientValidationField } from '@/lib/record-validation';

type PendingImage = { blob: Blob; previewUrl: string };
const incomplete = (status: PageStatus) => !status.loaded || status.busy || status.hasMore || !!status.error;

export const PatientRecordsView = ({
  initialPatientId,
  initialPatient,
  initialDossierView,
  initialTreatmentLink,
  visitPicker,
  onFinishVisitPicker,
  onListReplaced,
  patients, 
  consultations,
  demoBookings,
  online,
  toastMessage,
  inventory,
  clinicId,
  clinicName,
  clinicLetterhead = { address: '', phone: '', email: '' },
  userProfile,
  userSignature = null,
  aiEnabled,
  searchQuery,
  onCreatePatient,
  onUpdatePatient,
  billingGateway,
  onSaveConsultation,
  onChangeConsultation,
  onReturnVisitStock,
  triggerToast,
  paging,
  consultationPageStatus,
  patientSearch,
  catalogPageStatus,
  onLoadCatalog,
  showAppointments = true,
  canEdit = true,
  veterinarians = [],
  staffUid = '',
  staffName = ''
}: {
  initialPatientId?: string;
  initialPatient?: PatientRecord;
  initialDossierView?: DossierView;
  initialTreatmentLink?: { patientId: string; appointmentId: string; occurredAt: string } | null;
  visitPicker?: { origin: HTMLButtonElement };
  onFinishVisitPicker?: () => void;
  onListReplaced?: (replaced: boolean) => void;
  patients: PatientRecord[]; 
  consultations: Consultation[];
  demoBookings: Appointment[];
  online: boolean;
  toastMessage: string | null;
  inventory: InventoryItem[];
  clinicId: string | null;
  clinicName: string;
  clinicLetterhead?: ClinicLetterhead;
  userProfile?: UserAccountProfile;
  userSignature?: string | null;
  aiEnabled: boolean;
  onCreatePatient: (name: string, species: string, breed: string, gender: PatientRecord['gender'], owner: string, contact: string, weight: number, admissionTypes: string[], reason: string, pictures?: string[], attendingVet?: { id: string; name: string }, extras?: { birthDate?: string; birthDateEstimated?: boolean }) => Promise<PatientRecord | false>;
  onUpdatePatient: (record: PatientRecord, reportError: (message: string, field?: PatientValidationField) => void) => Promise<boolean>;
  searchQuery: string;
  billingGateway: BillingGateway;
  onSaveConsultation: (patient: PatientRecord, draft: ConsultationDraft) => Promise<boolean>;
  onChangeConsultation: (patient: PatientRecord, visit: Consultation, change: ConsultationChange) => Promise<boolean>;
  onReturnVisitStock?: (patient: PatientRecord, visit: Consultation) => Promise<boolean>;
  onToggleStatus: (id: string) => void;
  triggerToast: (msg: string) => void;
  paging?: { active: PageStatus; discharged: PageStatus; load: (kind: 'Active' | 'Discharged') => void };
  consultationPageStatus?: PageStatus;
  catalogPageStatus?: PageStatus;
  onLoadCatalog?: () => void;
  showAppointments?: boolean;
  patientSearch?: Omit<ClinicPatientSearchProps, 'onOpenPatient'> & {
    scopeKey: string;
    loadPatient: (id: string, stillOpen: () => boolean, forVisit?: boolean) => Promise<PatientRecord | null>;
  };
  canEdit?: boolean;
  veterinarians?: PrescriptionVetOption[];
  staffUid?: string;
  staffName?: string;
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [isSavingPatient, setIsSavingPatient] = useState(false);
  const [pendingImages, setPendingImages] = useState(0);
  const [adding, setAdding] = useState(false);
  const [savedAdmission, setSavedAdmission] = useState<PatientRecord | null>(null);
  const [clinicSearchRequest, setClinicSearchRequest] = useState<{ query: string; nonce: number; scopeKey: string } | null>(null);
  const addAction = useRef<HTMLButtonElement>(null);
  const admissionName = useRef<HTMLInputElement>(null);
  const patientsHeading = useRef<HTMLHeadingElement>(null);
  const admissionResult = useRef<HTMLDivElement>(null);
  const searchPanel = useRef<HTMLDivElement>(null);
  const latestPicker = useRef(visitPicker);
  const pickerResult = useRef<HTMLElement | null>(null);
  const showAdmission = adding && !visitPicker;
  useLayoutEffect(() => {
    latestPicker.current = visitPicker;
    if (visitPicker) searchPanel.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus();
  }, [visitPicker]);
  useLayoutEffect(() => {
    if (!showAdmission) return;
    admissionName.current?.focus();
    onListReplaced?.(true);
    return () => onListReplaced?.(false);
  }, [showAdmission, onListReplaced]);
  useLayoutEffect(() => {
    if (savedAdmission) admissionResult.current?.focus();
  }, [savedAdmission]);
  const demoLabExtraction = aiEnabled && clinicId === 'demo-clinic';
  const isDemo = clinicId === 'demo-clinic';

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      await exportPatientsPdf({
        clinicName, patients, consultations,
        patientsLimited: !!paging && (!online || incomplete(paging.active) || incomplete(paging.discharged)),
        consultationsLimited: !isDemo && (!online || !consultationPageStatus || incomplete(consultationPageStatus)),
      });
      triggerToast('Patient records PDF exported.');
    } catch (error) {
      console.error('[Patients] PDF export failed:', error);
      triggerToast('Could not export the patient records PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  // Form State
// Form State
  const [name, setName] = useState('');
  const [species, setSpecies] = useState('Canine');
  const [breed, setBreed] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female' | 'Unknown'>('Male'); // FIXED: Explicit union type  

  // FIXED: Renamed from owner -> ownerName and contact -> ownerContact
  const [ownerName, setOwnerName] = useState('');
  const [ownerContact, setOwnerContact] = useState('');
  
  const [weight, setWeight] = useState<number | string>('');
  const [birthDate, setBirthDate] = useState('');
  const [birthDateEstimated, setBirthDateEstimated] = useState(false);
  const [reason, setReason] = useState('');
  const [attendingVetId, setAttendingVetId] = useState('');
  const [selectedAdmissions, setSelectedAdmissions] = useState<string[]>(['Medical Checkup']);
  const [admissionAttempted, setAdmissionAttempted] = useState(false);
  const activeVets = veterinarians.filter(vet => vet.active !== false);
  
  const [newPatientImage, setNewPatientImage] = useState<PendingImage | null>(null);
  const [showFullReport, setShowFullReport] = useState(() =>
    Boolean(initialPatient) || patients.some(patient => patient.id === initialPatientId));

  // FIXED: Declared missing constant
  const admissionOptions = ['Grooming', 'Medical Checkup', 'Surgery', 'Confinement'];

  // Drawer & Verification State
  const [selectedPatientSnapshot, setSelectedPatient] = useState<PatientRecord | null>(() =>
    initialPatient ?? patients.find(patient => patient.id === initialPatientId) ?? null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<PatientRecord | null>(null);
  const [profileError, setProfileError] = useState<{ message: string; field?: PatientValidationField } | null>(null);
  const profileFieldError = (field: PatientValidationField) => profileError?.field === field
    ? { 'aria-invalid': true, 'aria-describedby': 'dossier-profile-save-error' } : {};
  const [linkedVisit, setLinkedVisit] = useState(initialTreatmentLink ?? null);
  const [recordingVisit, setRecordingVisit] = useState(Boolean(initialTreatmentLink));
  const [visitDirty, setVisitDirty] = useState(false);
  const [confirmDiscardVisit, setConfirmDiscardVisit] = useState(false);
  const keepEditingVisit = useRef<HTMLButtonElement>(null);
  const [dossierView, setDossierView] = useState<DossierView>(initialTreatmentLink ? 'Medical Details' : initialDossierView ?? 'Overview');
  const [medicalFilter, setMedicalFilter] = useState<'all' | 'visits' | 'labs'>('all');
  const [labDraft, setLabDraft] = useState<{ index: number; lab: LabResult } | null>(null);
  const [aiExtracting, setAiExtracting] = useState(false);
  const [labImagePrep, setLabImagePrep] = useState<LabImagePrepArgs>({ rotateDegrees: 0, cropTopPercent: 0 });
  const [labPrepPreview, setLabPrepPreview] = useState<{ key: string; dataUrl: string } | null>(null);
  const labDraftImageBlobRef = useRef<Blob | null>(null);
  const labHeaderPanelRef = useRef<string>('');
  const [prescriptionTarget, setPrescriptionTarget] = useState<{ visit?: Consultation } | null>(null);
  const [dischargeTarget, setDischargeTarget] = useState<{ visit?: Consultation } | null>(null);
  const [exportingStatement, setExportingStatement] = useState(false);
  const dossierGeneration = useRef(0);
  const dossierBody = useRef<HTMLDivElement>(null);
  const dossierDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!isSavingPatient && profileError?.field) {
      dossierDialog.current?.querySelector<HTMLElement>(`#dossier-edit-${profileError.field}`)?.focus();
    }
  }, [isSavingPatient, profileError]);
  const initDossierDialog = useCallback((element: HTMLDialogElement | null) => {
    dossierDialog.current = element;
    if (element && !element.open) element.showModal();
  }, []);
  useLayoutEffect(() => {
    if (recordingVisit && dossierView === 'Medical Details') {
      dossierBody.current?.querySelector<HTMLTextAreaElement>('#dossier-visit-notes')?.focus();
    }
  }, [recordingVisit, dossierView, selectedPatientSnapshot]);
  useLayoutEffect(() => {
    if (confirmDiscardVisit) keepEditingVisit.current?.focus();
  }, [confirmDiscardVisit]);
  const [patientDirectoryFilter, setPatientDirectoryFilter] = useState<'Active' | 'Discharged'>(() =>
    (initialPatient ?? patients.find(patient => patient.id === initialPatientId))?.status === 'Discharged' ? 'Discharged' : 'Active');
  const directoryTabs = useRef<HTMLDivElement>(null);
  const selectedId = showFullReport ? selectedPatientSnapshot?.id : undefined;
  const selection = JSON.stringify([clinicId, staffUid, selectedId]);
  const [confirmedPatient, setConfirmedPatient] = useState<{ selection: string; row: PatientRecord | null } | null>(null);
  const [lastDossierPatient, setLastDossierPatient] = useState<{ selection: string; row: PatientRecord } | null>(null);
  useEffect(() => {
    if (!clinicId || clinicId === 'demo-clinic' || !staffUid || !selectedId) return;
    let active = true;
    let release: (() => void) | undefined;
    const accept = (row: PatientRecord | null) => { if (active) setConfirmedPatient({ selection, row }); };
    void subscribeClinicPatient(clinicId, staffUid, selectedId, accept, () => accept(null)).then(unsubscribe => {
      if (active) release = unsubscribe;
      else unsubscribe();
    }).catch(error => { if (isClinicInventoryAccessDenied(error)) accept(null); });
    return () => { active = false; release?.(); };
  }, [clinicId, staffUid, selectedId, selection]);
  const confirmed = confirmedPatient?.selection === selection ? confirmedPatient.row : undefined;
  const listed = patients.find(patient => patient.id === selectedId);
  const remembered = lastDossierPatient?.selection === selection ? lastDossierPatient.row : null;
  let currentDossierPatient = selectedId && confirmed !== null ? selectedPatientSnapshot : null;
  if (currentDossierPatient) {
    // Resolve before rendering the recorder, and retain newer observations if a feed lags.
    for (const row of [remembered, listed, confirmed]) {
      if (row && (row.revision ?? 0) >= (currentDossierPatient.revision ?? 0)) currentDossierPatient = row;
    }
    if (currentDossierPatient !== remembered) setLastDossierPatient({ selection, row: currentDossierPatient });
  }
  // History and billing see the current patient; a profile edit keeps its starting revision.
  const selectedPatient = isEditing && currentDossierPatient ? selectedPatientSnapshot : currentDossierPatient;
  const dossierPatientId = currentDossierPatient?.id;
  const fetchBillingHistoryPage = useEffectEvent((patientId: string, after?: BillingCursor) =>
    billingGateway.history(patientId, after));
  const reversedVisitKey = canEdit && dossierPatientId
    ? JSON.stringify([clinicId, dossierPatientId, currentDossierPatient?.billing?.seq ?? 0, currentDossierPatient?.billing?.lastEntryId ?? ''])
    : '';
  const [loadedReversedVisits, setLoadedReversedVisits] = useState<{ key: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!reversedVisitKey || !dossierPatientId) return;
    let active = true;
    void (async () => {
      try {
        const entries: BillingEntry[] = [];
        let cursor: BillingCursor | undefined;
        for (let pageCount = 0; pageCount < 40; pageCount++) {
          const page = await fetchBillingHistoryPage(dossierPatientId, cursor);
          if (!active) return;
          entries.push(...page.entries);
          if (!page.next) break;
          cursor = page.next;
        }
        const consultationByChargeId = new Map<string, string>();
        for (const entry of entries) {
          if (entry.kind === 'charge' && entry.consultationId) {
            consultationByChargeId.set(entry.id, entry.consultationId);
          }
        }
        const reversed = new Set<string>();
        for (const entry of entries) {
          if (entry.kind !== 'reversal') continue;
          const visitId = consultationByChargeId.get(entry.originalEntryId)
            ?? (entry.originalEntryId.startsWith('VISIT-') ? entry.originalEntryId.slice('VISIT-'.length) : undefined);
          if (visitId) reversed.add(visitId);
        }
        if (active) setLoadedReversedVisits({ key: reversedVisitKey, ids: [...reversed] });
      } catch {
        // Billing history unavailable (e.g. offline or workspace switched).
      }
    })();
    return () => { active = false; };
  }, [reversedVisitKey, dossierPatientId]);
  const reversedVisitIds = useMemo(
    () => new Set(loadedReversedVisits?.key === reversedVisitKey ? loadedReversedVisits.ids : []),
    [loadedReversedVisits, reversedVisitKey],
  );
  const admissionDraftDirty = name !== '' || species !== 'Canine' || breed !== '' || gender !== 'Male'
    || ownerName !== '' || ownerContact !== '' || weight !== '' || birthDate !== '' || reason !== '' || attendingVetId !== ''
    || selectedAdmissions.length !== 1 || selectedAdmissions[0] !== 'Medical Checkup'
    || newPatientImage !== null;
  const profileDraftDirty = isEditing && !!editForm && !!selectedPatientSnapshot
    && JSON.stringify(editForm) !== JSON.stringify(selectedPatientSnapshot);
  const labDraftDirty = labDraft !== null;
  useUnsavedDraftGuard('patient-records',
    visitDirty || profileDraftDirty || labDraftDirty || admissionDraftDirty,
    visitDirty ? 'visit notes' : profileDraftDirty ? 'dossier profile changes' : labDraftDirty ? 'clinical record changes' : 'patient admission draft');
  const [focusedConsultation, setFocusedConsultation] = useState<{ selection: string; id: string; view: 'Medical Details' | 'Billing' }>();
  const focusVisitId = focusedConsultation?.selection === selection ? focusedConsultation.id : '';
  const linkedVisits = useDossierConsultations(clinicId, staffUid, dossierPatientId, 'linked');
  const pendingVisits = useDossierConsultations(clinicId, staffUid, dossierPatientId, 'pending');
  const focusedVisit = useDossierConsultations(clinicId, staffUid, dossierPatientId, 'visit', focusVisitId);
  const partialHistory = !isDemo && (!online || incomplete(linkedVisits.status));
  const partialPending = !isDemo && (!online || incomplete(pendingVisits.status));
  const history = useMemo(() => currentDossierPatient
    ? patientDossierHistory(currentDossierPatient, isDemo ? consultations : linkedVisits.records, !isDemo && linkedVisits.status.chronological)
    : { items: [], pending: [] },
  [currentDossierPatient, isDemo, consultations, linkedVisits.records, linkedVisits.status.chronological]);
  const focusedRecord = focusedVisit.records.find(visit => visit.patientId === dossierPatientId);
  const extraHistory = currentDossierPatient && focusedRecord && !history.items.some(item =>
    item.kind === 'visits' && item.visit.id === focusedRecord.id)
    ? patientDossierHistory(currentDossierPatient, [focusedRecord]).items.find(item => item.kind === 'visits') : undefined;
  const pending = isDemo ? history.pending : dossierPatientId
    ? pendingVisitCharges([...pendingVisits.records].sort(compareConsultationHistory), dossierPatientId) : [];
  const extraPending = focusedRecord && dossierPatientId && !pending.some(({ visit }) => visit.id === focusedRecord.id)
    && pendingVisits.status.hasMore ? pendingVisitCharges([focusedRecord], dossierPatientId) : [];
  const historyItems = extraHistory ? [...history.items, extraHistory].sort((a, b) =>
    a.time === b.time ? 0 : (b.time ?? -Infinity) - (a.time ?? -Infinity)) : history.items;
  const billingItems = [...extraPending, ...pending];
  const focusedVisitStatus = focusVisitId && (focusedVisit.status.error
    ? online ? <PageControls label="selected visit" status={focusedVisit.status} onLoad={focusedVisit.load} />
      : <p role="alert" className="vc-note">{focusedVisit.status.error}</p>
    : focusedVisit.status.loaded ? <p className="vc-note">
      {focusedRecord ? 'No pending charge for the selected visit.' : 'The selected visit is no longer available.'}
    </p> : <p role="status" className="vc-note">{online ? 'Checking the selected visit…' : 'Could not confirm the selected visit offline.'}</p>);
  const pendingDossierFocus = useRef('');
  useLayoutEffect(() => {
    const target = pendingDossierFocus.current;
    if (!target || !focusedRecord) return;
    const expected = dossierView === 'Medical Details' ? `dossier-visit-${focusedRecord.id}`
      : dossierView === 'Billing' ? billingVisitTarget(focusedRecord) : '';
    if (target !== expected) return;
    const element = dossierDialog.current?.querySelector<HTMLElement>(`#${CSS.escape(target)}`);
    if (element) {
      pendingDossierFocus.current = '';
      element.focus();
    }
  });

  function openDossier(patient: PatientRecord, forVisit = false) {
    dossierGeneration.current++;
    setFocusedConsultation(undefined);
    pendingDossierFocus.current = '';
    setLastDossierPatient(null);
    setSelectedPatient(patient);
    setIsEditing(false);
    setEditForm(null);
    labDraftImageBlobRef.current = null;
    setLabDraft(null);
    setPrescriptionTarget(null);
    setDischargeTarget(null);
    setProfileError(null);
    setLinkedVisit(null);
    setRecordingVisit(forVisit);
    setVisitDirty(false);
    setConfirmDiscardVisit(false);
    setDossierView(forVisit ? 'Medical Details' : 'Overview');
    setMedicalFilter('all');
    setShowFullReport(true);
  }

  function closeDossier() {
    if (isSavingPatient || pendingImages > 0) return;
    dossierDialog.current?.close();
    setShowFullReport(false);
    dossierGeneration.current++;
    setFocusedConsultation(undefined);
    pendingDossierFocus.current = '';
    setIsEditing(false);
    setEditForm(null);
    labDraftImageBlobRef.current = null;
    setLabDraft(null);
    setPrescriptionTarget(null);
    setDischargeTarget(null);
    setSelectedPatient(null);
    setLastDossierPatient(null);
    setRecordingVisit(false);
    setVisitDirty(false);
    setConfirmDiscardVisit(false);
    setLinkedVisit(null);
    const target = pickerResult.current;
    pickerResult.current = null;
    if (target) requestAnimationFrame(() => {
      (target.isConnected && !target.matches(':disabled') ? target : patientsHeading.current)?.focus();
    });
  }

  function requestCloseDossier() {
    if (isSavingPatient || pendingImages > 0) return;
    if (confirmDiscardVisit) {
      setConfirmDiscardVisit(false);
      requestAnimationFrame(() => dossierBody.current?.querySelector<HTMLElement>('#dossier-visit-notes')?.focus());
      return;
    }
    if (visitDirty) {
      setConfirmDiscardVisit(true);
      return;
    }
    if (labDraftDirty && !window.confirm('Discard unsaved clinical record changes? Your edits will be lost.')) return;
    if (profileDraftDirty && !window.confirm('Discard unsaved dossier profile changes? Your edits will be lost.')) return;
    closeDossier();
  }

  function discardVisitAndClose() {
    if (labDraftDirty && !window.confirm('Discard unsaved clinical record changes too? Your edits will be lost.')) return;
    if (profileDraftDirty && !window.confirm('Discard unsaved dossier profile changes too? Your edits will be lost.')) return;
    setVisitDirty(false);
    setConfirmDiscardVisit(false);
    closeDossier();
  }

  function cancelVisitPicker() {
    const origin = visitPicker?.origin;
    onFinishVisitPicker?.();
    (origin?.isConnected && !origin.disabled ? origin : patientsHeading.current)?.focus();
  }

  function changeDossierView(view: DossierView, target?: string) {
    pendingDossierFocus.current = '';
    setDossierView(view);
    if (view === 'Medical Details' && target && target !== 'dossier-visit-notes') setMedicalFilter('all');
    if (!target) dossierBody.current?.scrollTo({ top: 0 });
    else requestAnimationFrame(() => dossierDialog.current?.querySelector<HTMLElement>(`#${CSS.escape(target)}`)?.focus());
  }
  function openConsultationView(view: 'Medical Details' | 'Billing', visit: Consultation) {
    const target = view === 'Medical Details' ? `dossier-visit-${visit.id}` : billingVisitTarget(visit);
    changeDossierView(view, target);
    if (!isDemo && visit.patientId === dossierPatientId) {
      setFocusedConsultation({ selection, id: visit.id, view });
      pendingDossierFocus.current = target;
    }
  }
  const sanitizePhoneNumber = (value: string) => {
    return value.replace(/\D/g, '').slice(0, 15);
  };

  const isValidPhoneNumber = (value: string) => {
    return /^\d{10,15}$/.test(value);
  };
  const handleNewPatientImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const input = e.target;
    setPendingImages(count => count + 1);

    try {
      const image = await compressImageFileToBlob(file, PROFILE_IMAGE_OPTIONS);
      setNewPatientImage({ blob: image.blob, previewUrl: image.previewUrl });
    } catch (err) {
      console.error('[Images] Failed to encode patient photo', err);
      triggerToast("Could not read that image. Try a JPG or PNG file.");
    } finally {
      setPendingImages(count => count - 1);
      input.value = '';
    }
  };
  const handleEditProfilePictureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editForm) return;
    const input = e.target;
    setPendingImages(count => count + 1);

    try {
      const image = await compressImageFileToBlob(file, PROFILE_IMAGE_OPTIONS);
      const key = await uploadPatientImage({
        clinicId,
        patientId: editForm.id,
        blob: image.blob
      });

      setEditForm((prev) => {
        if (!prev) return prev;

        const existingPictures = prev.pictures || [];

        return {
          ...prev,
          profilePicture: key,
          pictures:
            existingPictures.length > 0
              ? [key, ...existingPictures.slice(1)]
              : [key]
        };
      });
    } catch (err) {
      console.error('[Images] Failed to upload profile picture', err);
      triggerToast(err instanceof Error ? err.message : "Could not read that image. Try a JPG or PNG file.");
    } finally {
      setPendingImages(count => count - 1);
      input.value = '';
    }
  };
  const handleLabDraftImageUpload = async (file: File) => {
    if (!currentDossierPatient || !labDraft) return;
    const expectedDraftId = labDraft.lab.id;
    setPendingImages(count => count + 1);

    try {
      const image = await compressImageFileToBlob(file, DOCUMENT_IMAGE_OPTIONS);
      const key = await uploadPatientImage({
        clinicId,
        patientId: currentDossierPatient.id,
        blob: image.blob
      });

      setLabDraft(prev => {
        if (!prev || prev.lab.id !== expectedDraftId) return prev;
        labDraftImageBlobRef.current = image.blob;
        setLabPrepPreview(null);
        return { ...prev, lab: { ...prev.lab, imageUrl: key } };
      });
    } catch (err) {
      console.error('[Images] Failed to upload lab printout', err);
      triggerToast(err instanceof Error ? err.message : "Could not read that image. Try a JPG or PNG file.");
    } finally {
      setPendingImages(count => count - 1);
    }
  };

  const prepareCurrentLabImageForAI = async (options: { rotateDegrees: 0 | 90 | 180 | 270; cropTopPercent: number }) => {
    let sourceBlob = labDraftImageBlobRef.current;
    const imageUrl = labDraft?.lab.imageUrl ?? '';
    if (!sourceBlob && imageUrl) {
      if (isDataUrl(imageUrl)) {
        const res = await fetch(imageUrl);
        sourceBlob = await res.blob();
      } else if (isStoredImageKey(imageUrl)) {
        const signed = await resolveStoredImageUrl(imageUrl);
        if (!signed) throw new Error('Could not load the stored lab photo. Re-upload the image to read it with AI.');
        const res = await fetch(signed);
        if (!res.ok) throw new Error('Could not fetch the stored lab photo.');
        sourceBlob = await res.blob();
      }
    }
    if (!sourceBlob) {
      throw new Error('Attach a lab printout photo first.');
    }
    return prepareLabImageForAI(sourceBlob, options);
  };

  const getFirebaseIdTokenForAI = async (): Promise<string> => {
    const { auth } = await initializeFirebase();
    const user = auth?.currentUser;
    if (!user) throw new Error('Sign in again to use clinic AI.');
    return user.getIdToken();
  };

  const prepareLabPreview = useEffectEvent(async (options: LabImagePrepArgs, previewKey: string) => {
    const prepared = await prepareCurrentLabImageForAI(options);
    return { key: previewKey, dataUrl: `data:${prepared.mimeType};base64,${prepared.base64}` };
  });

  const labPrepPreviewKey = labDraft?.lab.imageUrl
    ? `${labDraft.lab.id}::${labDraft.lab.imageUrl}::${labImagePrep.rotateDegrees}::${labImagePrep.cropTopPercent}`
    : '';
  const activeLabPrepPreview = (labImagePrep.rotateDegrees !== 0 || labImagePrep.cropTopPercent > 0)
    && labPrepPreview?.key === labPrepPreviewKey
    ? labPrepPreview.dataUrl
    : null;

  useEffect(() => {
    if (!labPrepPreviewKey || (labImagePrep.rotateDegrees === 0 && labImagePrep.cropTopPercent === 0)) return;
    let cancelled = false;
    void prepareLabPreview(labImagePrep, labPrepPreviewKey)
      .then(result => {
        if (!cancelled) setLabPrepPreview(result);
      })
      .catch(() => {
        // Keep the original preview with CSS rotation/crop overlay fallback.
      });
    return () => { cancelled = true; };
  }, [labPrepPreviewKey, labImagePrep]);

  const openNewLabDraft = () => {
    labDraftImageBlobRef.current = null;
    labHeaderPanelRef.current = 'New Diagnostic Panel';
    setLabImagePrep({ rotateDegrees: 0, cropTopPercent: 0 });
    setLabPrepPreview(null);
    setLabDraft({
      index: -1,
      lab: {
        id: crypto.randomUUID(),
        testName: 'New Diagnostic Panel',
        date: localDate(new Date()),
        findings: '',
        imageUrl: '',
      },
    });
  };

  const openEditLabDraft = (index: number) => {
    const target = currentDossierPatient?.labResults?.[index];
    if (!target) return;
    labDraftImageBlobRef.current = null;
    const cloned = JSON.parse(JSON.stringify(target)) as LabResult;
    labHeaderPanelRef.current = cloned.testName?.trim() || '';
    setLabImagePrep({ rotateDegrees: 0, cropTopPercent: 0 });
    setLabPrepPreview(null);
    setLabDraft({
      index,
      lab: {
        ...cloned,
        id: cloned.id || crypto.randomUUID(),
        findings: cloned.findings ?? '',
        imageUrl: cloned.imageUrl ?? '',
      },
    });
  };

  const saveLabDraft = async () => {
    if (!canEdit || !currentDossierPatient || !labDraft || isSavingPatient || pendingImages > 0 || aiExtracting) return;
    const hasAiMetadata = labDraft.lab.aiSummary !== undefined || Boolean(labDraft.lab.aiSource);
    const trimmedAiSummary = labDraft.lab.aiSummary?.trim() ?? '';
    const nextLab: LabResult = {
      ...labDraft.lab,
      testName: labDraft.lab.testName.trim() || 'Untitled record',
    };
    if (hasAiMetadata) {
      nextLab.aiReviewed = true;
      if (trimmedAiSummary) {
        nextLab.aiSummary = trimmedAiSummary;
      } else {
        delete nextLab.aiSummary;
      }
    }
    const nextLabs = [...(currentDossierPatient.labResults ?? [])];
    if (labDraft.index < 0) nextLabs.push(nextLab);
    else nextLabs[labDraft.index] = nextLab;
    const normalizedLabs = normalizeLabPanels(nextLabs) ?? [];
    const updated: PatientRecord = { ...currentDossierPatient, labResults: normalizedLabs };
    setIsSavingPatient(true);
    let saved = false;
    try {
      saved = await onUpdatePatient(updated, message => triggerToast(message));
    } finally {
      setIsSavingPatient(false);
    }
    if (!saved) return;
    if (!isEditing) setSelectedPatient(updated);
    labDraftImageBlobRef.current = null;
    setLabImagePrep({ rotateDegrees: 0, cropTopPercent: 0 });
    setLabPrepPreview(null);
    setLabDraft(null);
    triggerToast('Clinical record saved.');
  };

  const deleteLabRecord = async (index: number) => {
    if (!canEdit || !currentDossierPatient || isSavingPatient || pendingImages > 0) return;
    if (!window.confirm('Delete this saved lab panel? Saving permanently deletes it from the patient record.')) return;
    const nextLabs = (currentDossierPatient.labResults ?? []).filter((_, i) => i !== index);
    const updated: PatientRecord = { ...currentDossierPatient, labResults: nextLabs };
    setIsSavingPatient(true);
    let saved = false;
    try {
      saved = await onUpdatePatient(updated, message => triggerToast(message));
    } finally {
      setIsSavingPatient(false);
    }
    if (!saved) return;
    if (!isEditing) setSelectedPatient(updated);
    triggerToast('Clinical record deleted.');
  };

  const toggleAdmission = (type: string) => {
    if (selectedAdmissions.includes(type)) {
      setSelectedAdmissions(selectedAdmissions.filter(t => t !== type));
    } else {
      setSelectedAdmissions([...selectedAdmissions, type]);
    }
  };

  const trimmedName = name.trim();
  const trimmedBreed = breed.trim();
  const trimmedOwnerName = ownerName.trim();
  const cleanedContact = sanitizePhoneNumber(ownerContact);
  const weightNumber = weight === '' ? 0 : Number(weight);
  const weightError = weight === '' ? '' :
    weightNumber < 0.1 || weightNumber > 200 || Number(weightNumber.toFixed(1)) !== weightNumber
      ? 'Enter a weight from 0.1 to 200 kg, with at most one decimal place.' : '';
  const admissionErrors = {
    name: !trimmedName ? 'Enter the patient name.' :
      trimmedName.length > 150 ? 'Patient name is limited to 150 characters.' : '',
    weight: weightError,
    birthDate: birthDate && !isValidBirthDate(birthDate) ? 'Enter a valid birth date that is not in the future.' : '',
    phone: cleanedContact && !isValidPhoneNumber(cleanedContact)
      ? 'Owner contact number must contain 10 to 15 digits only.' : '',
  };
  const invalidAdmissionFields = Object.entries(admissionErrors).filter(([, message]) => message);
  const admissionFieldError = (field: keyof typeof admissionErrors) =>
    admissionAttempted && admissionErrors[field] ? { 'aria-invalid': true, 'aria-describedby': `admission-${field}-error` } : {};

const handleAdmitPatient = async (e: React.FormEvent) => {
  e.preventDefault();
  if (isSavingPatient || pendingImages) return;
  setAdmissionAttempted(true);
  if (invalidAdmissionFields.length > 0) {
    e.currentTarget.querySelector<HTMLElement>(`#admission-${invalidAdmissionFields[0][0]}`)?.focus();
    return;
  }

  setIsSavingPatient(true);
  try {
  const pictures: string[] = [];
  if (newPatientImage) {
    try {
      pictures.push(
        await uploadPatientImage({
          clinicId,
          patientId: 'unassigned',
          blob: newPatientImage.blob
        })
      );
    } catch (error) {
      console.error('[Images] Failed to upload patient photo', error);
      triggerToast(error instanceof Error ? error.message : 'Could not upload the patient photo.');
      return;
    }
  }

  const chosenVet = activeVets.find(vet => vet.id === attendingVetId);
  const saved = await onCreatePatient(
    trimmedName,
    species,
    trimmedBreed,
    gender,
    trimmedOwnerName,
    cleanedContact,
    weightNumber,
    selectedAdmissions,
    reason.trim(),
    pictures,
    chosenVet ? { id: chosenVet.id, name: chosenVet.name } : undefined,
    birthDate ? { birthDate, birthDateEstimated } : undefined
  );
  if (!saved) return;

  setAdding(false);
  setSavedAdmission(saved);
  resetAdmission();
  } finally {
    setIsSavingPatient(false);
  }
};

  function resetAdmission() {
    setName('');
    setSpecies('Canine');
    setBreed('');
    setGender('Male');
    setOwnerName('');
    setOwnerContact('');
    setWeight('');
    setBirthDate('');
    setBirthDateEstimated(false);
    setReason('');
    setAttendingVetId('');
    setSelectedAdmissions(['Medical Checkup']);
    setAdmissionAttempted(false);
    setNewPatientImage(null);
  }

  const leaveAdmission = () => {
    if (isSavingPatient || pendingImages > 0) return;
    setAdding(false);
    requestAnimationFrame(() => (addAction.current?.disabled ? patientsHeading.current : addAction.current)?.focus());
  };

  const discardAdmission = () => {
    if (isSavingPatient || pendingImages > 0) return;
    if (!window.confirm('Discard this unsaved patient admission? Your entries will be lost.')) return;
    resetAdmission();
    leaveAdmission();
  };

  const beginProfileEdit = () => {
    const draft = JSON.parse(JSON.stringify(selectedPatient)) as PatientRecord;
    const labResults = normalizeLabPanels(draft.labResults);
    const normalized = labResults ? { ...draft, labResults } : draft;
    setEditForm(normalized);
    setSelectedPatient(normalized);
    setProfileError(null);
    setIsEditing(true);
  };

  const cancelProfileEdit = () => {
    if (profileDraftDirty && !window.confirm('Discard unsaved dossier profile changes? Your edits will be lost.')) return;
    setIsEditing(false);
    setEditForm(null);
    setProfileError(null);
  };
  
  const handleEditChange = (field: keyof PatientRecord, value: PatientRecord[keyof PatientRecord]) => {
    if (editForm) {
      setEditForm({ ...editForm, [field]: value });
    }
  };

const searchedPatients = patients.filter((pat) => {
  const q = searchQuery.toLowerCase();

  return (
    pat.name.toLowerCase().includes(q) ||
    pat.ownerName.toLowerCase().includes(q) ||
    (pat.attendingVetName ?? '').toLowerCase().includes(q) ||
    pat.id.toLowerCase().includes(q) ||
    pat.species.toLowerCase().includes(q) ||
    pat.breed.toLowerCase().includes(q)
  );
});

const activePatients = searchedPatients.filter(
  (pat) => pat.status !== 'Discharged'
);

const dischargedPatients = searchedPatients.filter(
  (pat) => pat.status === 'Discharged'
);

const visiblePatients =
  patientDirectoryFilter === 'Active'
    ? activePatients
    : dischargedPatients;
const otherTab = patientDirectoryFilter === 'Active' ? 'Discharged' : 'Active';
const otherTabHasMatches = (otherTab === 'Active' ? activePatients : dischargedPatients).length > 0;


  return (
    <div className="space-y-6 relative">
      {!canEdit && <p role="status" className="rounded-xl border border-warning-stroke bg-warning-wash p-3 text-sm text-warning-text-deep">
         Read-only workspace. Changes require an online clinic session.
      </p>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="vc-kicker">Clinical records / Directory</p>
          <h2 ref={patientsHeading} tabIndex={-1} className="daybook-title">
            Patients
          </h2>
          {!showAdmission && !visitPicker && <p className="mt-1 text-sm text-muted">Choose a chart by patient, guardian and record ID.</p>}
        </div>
        {!showAdmission && !visitPicker && <div className="flex flex-wrap gap-2">
        <button ref={addAction} type="button" disabled={!canEdit || isSavingPatient}
          className="vc-btn vc-btn-primary" onClick={() => { setSavedAdmission(null); setAdding(true); }}>Add patient</button>
        <button
          type="button"
          onClick={handleExportPdf}
          disabled={isExporting || patients.length === 0}
          className="vc-btn ml-auto"
        >
          {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Export {paging ? 'loaded records ' : ''}PDF
        </button>
        </div>}
      </div>

      {visitPicker && <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold text-ink">Choose a patient to record a visit</h3>
        <button type="button" className="vc-btn" onClick={cancelVisitPicker}>Cancel patient selection</button>
      </div>}
      {savedAdmission && !visitPicker && <div ref={admissionResult} tabIndex={-1} className="rounded-xl border border-line bg-panel p-3">
        <p role="status" className="text-sm font-semibold">
          Patient admitted: {savedAdmission.name} · {savedAdmission.ownerName} · {savedAdmission.id}
        </p>
        <button type="button" className="vc-btn mt-2" disabled={!patients.some(patient => patient.id === savedAdmission.id)}
          onClick={() => {
            const patient = patients.find(patient => patient.id === savedAdmission.id);
            if (patient) openDossier(patient);
          }}>Open record</button>
      </div>}
      {patientSearch && <div ref={searchPanel} hidden={showAdmission}><ClinicPatientSearch
        key={patientSearch.scopeKey}
        online={patientSearch.online} isCurrent={patientSearch.isCurrent} load={patientSearch.load}
        request={clinicSearchRequest?.scopeKey === patientSearch.scopeKey ? clinicSearchRequest : null}
        choosingForVisit={!!visitPicker}
        onOpenPatient={async (id, stillOpen, origin) => {
          const current = () => stillOpen() && latestPicker.current === visitPicker;
          const patient = await patientSearch.loadPatient(id, current, !!visitPicker);
          if (!patient || !current()) return;
          if (visitPicker) {
            pickerResult.current = origin;
            setAdding(false);
          }
          openDossier(patient, !!visitPicker);
        }}
      /></div>}

      <div>
        {showAdmission && <div className="h-fit rounded-[14px] border border-line bg-panel p-6 shadow-[0_2px_10px_#243e5607]">
          <div className="mb-3 flex flex-wrap gap-2">
            <button type="button" className="vc-btn" disabled={isSavingPatient || pendingImages > 0}
              onClick={leaveAdmission}>Back to patient directory</button>
            {admissionDraftDirty && <button type="button" className="vc-btn" disabled={isSavingPatient || pendingImages > 0}
              onClick={discardAdmission}>Discard admission draft</button>}
          </div>
          <h3 className="mb-4 flex items-center gap-2 text-lg font-bold text-ink">
            <Activity className="w-5 h-5 text-accent" />
            Add Patient
          </h3>

          <form onSubmit={handleAdmitPatient} noValidate className="space-y-4">
            <fieldset disabled={!canEdit || isSavingPatient} className="contents">
            <div>
              <label htmlFor="admission-name" className="text-xs font-bold text-content-copy block mb-1">
                Patient Name *
              </label>
              <input
                id="admission-name"
                ref={admissionName}
                {...admissionFieldError('name')}
                type="text"
                required
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-sm text-content-title focus:ring-2 focus:ring-accent outline-none font-bold"
                placeholder="e.g. Buster"
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="admission-species" className="text-xs font-bold text-content-copy block mb-1">
                  Species
                </label>
                <select
                  id="admission-species"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs font-bold text-content-title outline-none"
                  value={species}
                  onChange={e => setSpecies(e.target.value)}
                >
                  <option value="Canine">Canine</option>
                  <option value="Feline">Feline</option>
                  <option value="Avian">Avian</option>
                  <option value="Exotic">Exotic</option>
                </select>
              </div>

              <div>
                <label htmlFor="admission-breed" className="text-xs font-bold text-content-copy block mb-1">
                  Breed
                </label>
                <input
                  id="admission-breed"
                  type="text"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs text-content-title outline-none"
                  placeholder="e.g. Aspin (optional)"
                  value={breed}
                  onChange={e => setBreed(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="admission-weight" className="text-xs font-bold text-content-copy block mb-1">
                  Weight (kg)
                </label>
                <input
                  id="admission-weight"
                  type="number"
                  {...admissionFieldError('weight')}
                  step="0.1"
                  min="0.1"
                  max="200"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs text-content-title outline-none"
                  placeholder="Optional"
                  value={weight}
                  onChange={e => {
                    const value = e.target.value;
                    setWeight(value === '' ? '' : Math.max(0, Number(value)));
                  }}
                />
              </div>

              <div>
                <label htmlFor="admission-gender" className="text-xs font-bold text-content-copy block mb-1">
                  Gender
                </label>
                <select
                  id="admission-gender"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs font-bold text-content-title outline-none"
                  value={gender}
                  onChange={e =>
                    setGender(e.target.value as 'Male' | 'Female' | 'Unknown')
                  }
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Unknown">Unknown</option>
                </select>
              </div>
            </div>

            <div className="border-t border-hairline pt-3">
              <BirthDateField
                id="admission-birthDate"
                birthDate={birthDate}
                estimated={birthDateEstimated}
                disabled={!canEdit || isSavingPatient}
                errorProps={admissionFieldError('birthDate')}
                onChange={(nextDate, nextEst) => {
                  setBirthDate(nextDate);
                  setBirthDateEstimated(nextEst);
                }}
              />
            </div>

            <div className="border-t border-hairline pt-3 space-y-3">
              <h4 className="text-[10px] font-black text-content-faint uppercase tracking-wider">
                Owner Contact Details (optional)
              </h4>

              <label htmlFor="admission-guardian" className="block text-xs font-bold text-content-copy">Guardian name</label>
              <input
                id="admission-guardian"
                type="text"
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs font-bold text-content-title outline-none"
                placeholder="Guardian Name (optional)"
                value={ownerName}
                onChange={e => setOwnerName(e.target.value)}
              />

              <label htmlFor="admission-phone" className="block text-xs font-bold text-content-copy">Phone number</label>
              <input
                id="admission-phone"
                {...admissionFieldError('phone')}
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs text-content-title outline-none"
                placeholder="Phone Number (optional)"
                value={ownerContact}
                onChange={e => setOwnerContact(sanitizePhoneNumber(e.target.value))}
              />
            </div>

            <div id="admission-purpose" tabIndex={-1} role="group" aria-labelledby="admission-purpose-label"
              className="border-t border-hairline pt-3 space-y-2">
              <p id="admission-purpose-label" className="text-xs font-bold text-content-copy block">
                Admission Purpose
              </p>

              <div className="flex flex-wrap gap-1.5">
                {admissionOptions.map(option => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={selectedAdmissions.includes(option)}
                    onClick={() => toggleAdmission(option)}
                    className={`px-3 py-1 rounded-full text-[10px] font-bold border transition-all ${
                      selectedAdmissions.includes(option)
                        ? 'bg-accent text-white border-accent shadow-sm'
                        : 'bg-panel text-content-secondary border-outline-soft hover:border-brand-stroke-strong'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-hairline pt-3 space-y-1.5">
              <label htmlFor="admission-attending-vet" className="block text-xs font-bold text-content-copy">
                Attending veterinarian
              </label>
              <select
                id="admission-attending-vet"
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs font-bold text-content-title outline-none"
                value={attendingVetId}
                onChange={e => setAttendingVetId(e.target.value)}
              >
                <option value="">Unassigned</option>
                {activeVets.map(vet => (
                  <option key={vet.id} value={vet.id}>
                    {vet.name}{vet.position ? ` — ${vet.position}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <details className="space-y-3 rounded-xl border border-line p-3">
              <summary className="cursor-pointer font-semibold text-content-heading">Optional photo and notes
                {(newPatientImage || reason.trim()) && <span className="text-sm font-normal text-muted"> · Draft added</span>}
              </summary>
              <div className="flex flex-wrap items-center gap-3">
                {newPatientImage && <StoredImage value={newPatientImage.previewUrl} alt="Patient preview"
                  className="h-20 w-20 rounded-xl object-cover" />}
                <div className="min-w-0 space-y-2">
                  <label htmlFor="newPatientImageUpload" className="block text-xs font-bold text-content-copy">
                    Patient profile photo
                  </label>
                  <input type="file" id="newPatientImageUpload" accept="image/*"
                    className="block w-full min-w-0 text-sm text-content-copy"
                    disabled={isSavingPatient || pendingImages > 0}
                    onChange={handleNewPatientImageUpload} />
                  {newPatientImage && <button type="button" className="vc-btn vc-btn-sm"
                    onClick={() => setNewPatientImage(null)}>Remove photo</button>}
                </div>
              </div>
              <div>
                <label htmlFor="admission-complaint" className="text-xs font-bold text-content-copy block mb-1">
                  Chief complaint
                </label>
                <textarea
                  id="admission-complaint"
                  className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs text-content-title outline-none h-16 resize-none"
                  placeholder="Clinical symptoms..."
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                />
              </div>
            </details>

            {admissionAttempted && invalidAdmissionFields.length > 0 && (
              <div role="alert" className="rounded-xl border border-danger-stroke bg-danger-wash p-3 text-sm text-danger-text">
                <p className="font-bold">Check the admission details:</p>
                <ul className="list-disc pl-5">
                  {invalidAdmissionFields.map(([field, message]) =>
                    <li key={field} id={`admission-${field}-error`}>
                      <a className="underline" href={`#admission-${field}`} onClick={event => {
                        event.preventDefault();
                        document.getElementById(`admission-${field}`)?.focus();
                      }}>{message}</a>
                    </li>)}
                </ul>
              </div>
            )}
            <button
              type="submit"
              disabled={isSavingPatient || pendingImages > 0}
              className="vc-btn vc-btn-primary w-full py-3 text-xs"
            >
              Admit Patient to Directory
            </button>
            </fieldset>
          </form>
        </div>}

<div hidden={showAdmission || !!visitPicker} className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-[0_2px_10px_#243e5607]">
  <div className="p-3 sm:p-5 border-b border-outline-soft bg-panel-subtle/50 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="daybook-directory-heading">
          Patient Directory
        </h3>
      </div>

      <span className="text-xs font-bold text-content-hint bg-panel-pressed px-3 py-1 rounded-full w-fit">
        {visiblePatients.length} {paging ? 'loaded records' : 'records'}
      </span>
    </div>

    <div ref={directoryTabs} className="flex flex-wrap gap-2">
      {(['Active', 'Discharged'] as const).map((filter) => (
        <button
          key={filter}
          type="button"
          aria-pressed={patientDirectoryFilter === filter}
          onClick={() => {
            setPatientDirectoryFilter(filter);
            if (paging && filter === 'Discharged' && !paging.discharged.loaded) paging.load(filter);
          }}
          className={`daybook-directory-tab px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
            patientDirectoryFilter === filter
              ? 'border-accent bg-accent text-white shadow-sm'
              : 'bg-panel text-content-secondary border-outline-soft hover:border-outline'
          }`}
        >
          {filter === 'Active'
            ? `Active (${activePatients.length})`
            : `Discharged (${dischargedPatients.length})`}
        </button>
      ))}
    </div>
  </div>
          {paging && <PageControls label={patientDirectoryFilter === 'Active' ? 'active patients' : 'discharged patients'}
            status={patientDirectoryFilter === 'Active' ? paging.active : paging.discharged}
            onLoad={() => paging.load(patientDirectoryFilter)} />}

          <div className="overflow-x-auto">
            <table className="vc-table daybook-directory" aria-label="Patient directory">
              <thead>
                <tr className="bg-panel-subtle text-content-hint text-[10px] font-black tracking-wider uppercase border-b border-outline-soft">
                  <th className="p-4">Patient Profile</th>
                  <th className="p-4">Admission Tags</th>
                  <th className="p-4">Status</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-hairline text-sm">
                {visiblePatients.map((pat) => (
                  <tr
                    key={pat.id}
                    className="hover:bg-panel-subtle/80 transition-colors cursor-pointer group"
                    onClick={() => {
                      openDossier(pat);
                    }}
                  >
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl border border-outline-soft overflow-hidden bg-panel-raised flex items-center justify-center flex-shrink-0">
                          {pat.profilePicture || pat.pictures?.[0] ? (
                            <StoredImage
                              value={pat.profilePicture || pat.pictures?.[0]}
                              alt={pat.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <PawPrint className="w-5 h-5 text-brand-text" />
                          )}
                        </div>

                        <div className="daybook-identity min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button type="button" aria-describedby={`guardian-${pat.id}`} className="daybook-chart-link text-left text-base text-content-title group-hover:text-brand-text"
                              onClick={event => {
                                event.stopPropagation();
                                openDossier(pat);
                              }}>
                              {pat.name}
                            </button>
                            {pat.clinicalAlerts && pat.clinicalAlerts.length > 0 && (
                              <span
                                className="inline-flex items-center gap-1 rounded bg-danger-wash px-1.5 py-0.5 text-[10px] font-black uppercase text-danger-text-deep border border-danger-stroke"
                                title={pat.clinicalAlerts.map(a => a.text).join('; ')}
                              >
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                {pat.clinicalAlerts.length === 1 ? 'Alert' : `${pat.clinicalAlerts.length} Alerts`}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-content-faint font-medium">
                            {[pat.species, pat.breed, formatPetAge(pat.birthDate, pat.birthDateEstimated)].filter(Boolean).join(' • ')}
                          </p>
                          <p id={`guardian-${pat.id}`} className="mt-1 text-xs text-content-copy">
                            Guardian: {pat.ownerName || 'Not recorded'} · <span className="font-mono">{pat.id}</span>
                            {pat.attendingVetName && <> · Attending: <strong>{pat.attendingVetName}</strong></>}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="p-4">
                      <div className="flex flex-wrap gap-1">
                        {(pat.admissionTypes || pat.tags || ['Medical Checkup']).map(
                          (type: string, i: number) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded text-[10px] font-bold bg-panel-raised text-content-secondary border border-outline-soft"
                            >
                              {type}
                            </span>
                          )
                        )}
                      </div>
                    </td>

                    <td className="p-4">
                      <span
                        className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                          pat.status === 'Ready for Pickup' ||
                          pat.status === 'Discharged'
                            ? 'bg-success-wash text-success-text border-success-stroke'
                            : pat.status === 'Confined' ||
                              pat.status === 'Waiting'
                            ? 'bg-warning-wash text-warning-icon border-warning-stroke'
                            : 'bg-info-wash text-info-text border-info-stroke'
                        }`}
                      >
                        {pat.status}
                      </span>
                    </td>
                  </tr>
                ))}

                {visiblePatients.length === 0 && (
                  <tr>
                    <td colSpan={3} className="p-12 text-center text-content-faint">
                      <PawPrint className="w-8 h-8 mx-auto mb-2 opacity-20" />
                      {searchQuery.trim() ? <>
                        <p>No matching loaded {patientDirectoryFilter.toLowerCase()} patients.</p>
                        {otherTabHasMatches ? <button type="button" className="vc-btn mt-2" onClick={() => {
                          setPatientDirectoryFilter(otherTab);
                          requestAnimationFrame(() => directoryTabs.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus());
                        }}>Show {otherTab.toLowerCase()} matches</button> : patientSearch?.online && <button
                          type="button" className="vc-btn vc-btn-primary mt-2"
                          onClick={() => {
                            setClinicSearchRequest({ query: searchQuery, nonce: Date.now(), scopeKey: patientSearch.scopeKey });
                            requestAnimationFrame(() => searchPanel.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus());
                          }}>
                          Search all clinic patients for “{searchQuery.trim()}”
                        </button>}
                      </> : `No ${patientDirectoryFilter.toLowerCase()} patients in the loaded directory.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>            
      {showFullReport && confirmed === null && <p role="status" className="vc-note">
        This patient is no longer available in the clinic.
      </p>}
      {showFullReport && selectedPatient && currentDossierPatient && (
        <dialog
          id="patient-dossier"
          aria-labelledby="patient-dossier-title"
          ref={initDossierDialog}
          onCancel={event => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            requestCloseDossier();
          }}
          className="daybook-dialog fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-5xl overflow-hidden p-0 text-content-heading shadow-2xl"
        >
          <div className="flex max-h-[calc(100dvh-1rem)] flex-col md:max-h-[90dvh]">
            <header className="shrink-0 border-b border-hairline bg-panel px-3 pt-3 sm:px-6 sm:pt-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-brand-stroke bg-brand-wash">
                    {currentDossierPatient.profilePicture || currentDossierPatient.pictures?.[0]
                      ? <StoredImage value={currentDossierPatient.profilePicture || currentDossierPatient.pictures?.[0]} alt="" className="h-full w-full object-cover" />
                      : <PawPrint className="h-6 w-6 text-brand-text" aria-hidden="true" />}
                  </div>
                  <div className="min-w-0 break-words">
                    <h2 id="patient-dossier-title" className="text-xs font-bold text-content-secondary">Patient Clinical Dossier</h2>
                    <h3 className="daybook-patient-name text-content-title">{currentDossierPatient.name}</h3>
                    <p className="text-xs text-content-secondary">{[currentDossierPatient.species, currentDossierPatient.breed, formatPetAge(currentDossierPatient.birthDate, currentDossierPatient.birthDateEstimated), currentDossierPatient.id].filter(Boolean).join(' · ')}</p>
                    <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-content-copy">
                      <span>Guardian: <strong>{currentDossierPatient.ownerName || 'Not recorded'}</strong></span>
                      {currentDossierPatient.ownerContact
                        ? <a className="font-semibold text-brand-text underline" href={`tel:${currentDossierPatient.ownerContact.replace(/[^\d+]/g, '')}`}>{currentDossierPatient.ownerContact}</a>
                        : <span>No phone on file</span>}
                      {currentDossierPatient.attendingVetName && (
                        <span>· Attending: <strong>{currentDossierPatient.attendingVetName}</strong></span>
                      )}
                    </p>
                  </div>
                </div>
                <button type="button" aria-label="Close dossier" disabled={isSavingPatient || pendingImages > 0}
                  onClick={requestCloseDossier} className="vc-btn shrink-0">
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <nav className="flex w-full gap-1 sm:w-auto" aria-label="Patient dossier views">
                  {dossierViews.map(view => (
                    <button key={view} type="button" aria-current={dossierView === view ? 'page' : undefined}
                      onClick={() => changeDossierView(view)}
                      className={`min-h-10 flex-1 whitespace-nowrap rounded-t-lg border-b-2 px-1.5 text-center text-xs font-bold sm:flex-none sm:px-3 sm:text-sm ${dossierView === view
                        ? 'border-brand-outline bg-brand-wash text-brand-text-strong' : 'border-transparent text-content-copy hover:bg-panel-subtle'}`}>
                      {view}
                    </button>
                  ))}
                </nav>
                <div className="flex flex-wrap gap-2 pb-1">
                  {canEdit && <button type="button" aria-label="Record visit for this patient"
                    onClick={() => {
                      setRecordingVisit(true);
                      changeDossierView('Medical Details', 'dossier-visit-notes');
                    }} className="vc-btn vc-btn-sm vc-btn-primary">
                    <PlusCircle className="h-4 w-4" aria-hidden="true" />
                    Record visit
                  </button>}
                  <button type="button" onClick={() => setPrescriptionTarget({})} className="vc-btn vc-btn-sm">
                    <Printer className="h-4 w-4" aria-hidden="true" /> Print / Export Rx
                  </button>
                  <button type="button" onClick={() => setDischargeTarget({})} className="vc-btn vc-btn-sm">
                    <FileText className="h-4 w-4" aria-hidden="true" /> Discharge Summary
                  </button>
                  {!isEditing && <button type="button" onClick={() => window.print()} className="vc-btn vc-btn-sm">
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Print / Export
                  </button>}
                </div>
              </div>
            </header>

            <ClinicalAlertBanner alerts={currentDossierPatient.clinicalAlerts} />

            {confirmDiscardVisit && <section role="alertdialog" aria-labelledby="dossier-discard-visit-title"
              aria-describedby="dossier-discard-visit-description"
              className="shrink-0 space-y-3 border-b border-warning-stroke bg-warning-wash p-3 text-warning-text-deep sm:p-6">
              <h3 id="dossier-discard-visit-title" className="text-lg font-bold">Discard unsaved visit?</h3>
              <p id="dossier-discard-visit-description" className="text-sm">
                The clinical notes, items and visit details in this visit have not been saved. Closing the dossier will discard them.
              </p>
              <div className="flex flex-wrap gap-2">
                <button ref={keepEditingVisit} type="button" className="vc-btn" onClick={() => {
                  setConfirmDiscardVisit(false);
                  requestAnimationFrame(() => dossierBody.current?.querySelector<HTMLElement>('#dossier-visit-notes')?.focus());
                }}>Keep editing</button>
                <button type="button" className="vc-btn vc-btn-danger" onClick={discardVisitAndClose}>Discard visit and close</button>
              </div>
            </section>}
            {toastMessage && <p role="status" className="border-b border-hairline bg-panel-subtle px-3 py-2 text-sm font-medium text-content-copy sm:px-6">{toastMessage}</p>}
            <div ref={dossierBody} data-dossier-body hidden={confirmDiscardVisit} className="min-h-0 flex-1 overflow-y-auto bg-panel-subtle p-3 sm:p-6">
              {!canEdit && <p role="status" className="vc-note mb-3">Read-only dossier. Changes require an online clinic session with edit access.</p>}

              <section aria-labelledby="dossier-overview-title" hidden={dossierView !== 'Overview'} className="space-y-3 print:hidden">
                <h3 id="dossier-overview-title" className="text-lg font-bold">Overview</h3>
                <HouseholdSummaryCard
                  patient={currentDossierPatient}
                  siblings={findHouseholdPatients(currentDossierPatient, patients)}
                  onSelectPet={pet => openDossier(pet)}
                />
                <PatientDossierOverview patient={currentDossierPatient} historyItems={historyItems} partialHistory={partialHistory}
                  pending={pending} partialPending={partialPending}
                  onOpen={changeDossierView} demoBookings={demoBookings} clinicId={clinicId} uid={staffUid} online={online}
                  showAppointments={showAppointments} />
              </section>

              <section aria-labelledby="dossier-medical-title" className={`space-y-4 ${dossierView !== 'Medical Details' ? 'hidden print:block' : ''}`}>
                <h3 id="dossier-medical-title" tabIndex={-1} className="text-lg font-bold">Medical Details</h3>
                {recordingVisit && <div data-linked-visit={linkedVisit ? '' : undefined} className="print:hidden"><VisitRecorder
                  key={currentDossierPatient.id}
                  patient={currentDossierPatient} inventory={inventory} canEdit={canEdit}
                  staffUid={staffUid} staffName={staffName}
                  catalogPageStatus={catalogPageStatus} onLoadCatalog={onLoadCatalog}
                  onDirtyChange={setVisitDirty}
                  appointmentId={linkedVisit?.patientId === currentDossierPatient.id ? linkedVisit.appointmentId : null}
                  initialOccurredAt={linkedVisit?.patientId === currentDossierPatient.id ? linkedVisit.occurredAt : undefined}
                  useClinicClock={!!clinicId && clinicId !== 'demo-clinic'}
                  onSave={async draft => {
                    const generation = dossierGeneration.current;
                    const saved = await onSaveConsultation(currentDossierPatient, draft);
                    if (dossierGeneration.current !== generation) return false;
                    if (saved && !isDemo && draft.operationId) setFocusedConsultation({ selection, id: draft.operationId, view: 'Medical Details' });
                    return saved;
                  }}
                  onClose={saved => {
                    setVisitDirty(false);
                    setConfirmDiscardVisit(false);
                    if (!saved && visitPicker && pickerResult.current) {
                      closeDossier();
                      return;
                    }
                    if (saved && visitPicker && pickerResult.current) onFinishVisitPicker?.();
                    setRecordingVisit(false);
                    setLinkedVisit(null);
                    if (dossierView === 'Medical Details') {
                      if (saved) setMedicalFilter('all');
                      dossierDialog.current?.querySelector<HTMLElement>(saved ? '#dossier-medical-title' : '[aria-label="Record visit for this patient"]')?.focus();
                    }
                  }}
                  triggerToast={triggerToast}
                /></div>}
                {(() => {
                  const labItems = historyItems.filter(item => item.kind === 'labs');
                  const visitItems = historyItems.filter(item => item.kind === 'visits');
                  return <>
                    <div role="group" aria-label="Filter medical details" className="flex flex-wrap gap-2 print:hidden">
                      {([
                        ['all', 'All'],
                        ['labs', `Records and pictures (${labItems.length})`],
                        ['visits', `Visits and treatments (${visitItems.length})`],
                      ] as const).map(([key, label]) => (
                        <button key={key} type="button" aria-pressed={medicalFilter === key}
                          onClick={() => setMedicalFilter(key)}
                          className={`vc-btn vc-btn-sm ${medicalFilter === key ? 'vc-btn-primary' : ''}`}>
                          {label}
                        </button>
                      ))}
                    </div>

                    <section id="medical-records" tabIndex={-1} aria-labelledby="medical-records-title"
                      className={`space-y-3 ${medicalFilter === 'visits' ? 'hidden print:block' : ''}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 id="medical-records-title" className="text-base font-bold text-content-heading">Clinical records and pictures</h4>
                        {canEdit && !labDraft && (
                          <button type="button" className="vc-btn vc-btn-sm print:hidden"
                            disabled={isSavingPatient || pendingImages > 0}
                            onClick={openNewLabDraft}>
                            + Add record
                          </button>
                        )}
                      </div>

                      {labDraft && (
                        <fieldset disabled={!canEdit || isSavingPatient} className="space-y-4 rounded-xl border border-outline-soft bg-panel p-4 shadow-sm print:hidden">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              aria-label="Record panel name"
                              className="vc-input min-w-0 flex-1 basis-44"
                              value={labDraft.lab.testName}
                              onChange={e => {
                                const nextName = e.target.value;
                                const prevSynced = labHeaderPanelRef.current;
                                setLabDraft(prev => {
                                  if (!prev) return prev;
                                  const nextSummary = prev.lab.aiSummary !== undefined
                                    ? syncSummaryPanelName(prev.lab.aiSummary, prevSynced || prev.lab.testName, nextName)
                                    : prev.lab.aiSummary;
                                  if (nextName.trim() && nextSummary !== prev.lab.aiSummary) {
                                    labHeaderPanelRef.current = nextName.trim();
                                  }
                                  return {
                                    ...prev,
                                    lab: {
                                      ...prev.lab,
                                      testName: nextName,
                                      ...(prev.lab.aiSummary !== undefined ? { aiSummary: nextSummary } : {}),
                                    },
                                  };
                                });
                              }}
                              placeholder="Panel Name (e.g. Complete Blood Count)"
                            />
                            <input
                              type="text"
                              aria-label="Record date"
                              className="vc-input w-36 max-w-full"
                              value={labDraft.lab.date}
                              onChange={e => setLabDraft(prev => prev ? { ...prev, lab: { ...prev.lab, date: e.target.value } } : prev)}
                              placeholder="MM/DD/YYYY"
                            />
                          </div>

                          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                            <div>
                              {labDraft.lab.imageUrl ? (
                                <div className="relative h-44 w-full overflow-hidden rounded-xl bg-slate-900">
                                  <div
                                    className="h-full w-full transition-transform duration-150"
                                    style={!activeLabPrepPreview && labImagePrep.rotateDegrees
                                      ? { transform: `rotate(${labImagePrep.rotateDegrees}deg)` }
                                      : undefined}
                                  >
                                    <StoredImage
                                      value={activeLabPrepPreview ?? labDraft.lab.imageUrl}
                                      className="h-full w-full object-contain"
                                      alt="Lab Printout"
                                    />
                                  </div>
                                  {!activeLabPrepPreview && labImagePrep.cropTopPercent > 0 && (
                                    <div
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-x-0 top-0 border-b-2 border-dashed border-amber-400 bg-black/60"
                                      style={{ height: `${labImagePrep.cropTopPercent}%` }}
                                    />
                                  )}
                                  {(labImagePrep.rotateDegrees !== 0 || labImagePrep.cropTopPercent > 0) && (
                                    <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                      {[
                                        labImagePrep.rotateDegrees ? `Rotated ${labImagePrep.rotateDegrees}°` : '',
                                        labImagePrep.cropTopPercent ? `Top ${labImagePrep.cropTopPercent}% trimmed` : '',
                                      ].filter(Boolean).join(' · ')}
                                    </span>
                                  )}
                                  <button type="button"
                                    disabled={aiExtracting}
                                    onClick={() => {
                                      labDraftImageBlobRef.current = null;
                                      setLabImagePrep({ rotateDegrees: 0, cropTopPercent: 0 });
                                      setLabPrepPreview(null);
                                      setLabDraft(prev => prev ? { ...prev, lab: { ...prev.lab, imageUrl: '' } } : prev);
                                    }}
                                    className="absolute top-2 right-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-red-600/90 px-3 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50">
                                    Remove
                                  </button>
                                </div>
                              ) : (
                                <label className="flex h-44 w-full cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-outline bg-panel-subtle p-3 text-center transition-colors hover:bg-panel focus-within:ring-2 focus-within:ring-brand-text">
                                  <FileSpreadsheet className="mb-2 h-6 w-6 text-content-faint" aria-hidden="true" />
                                  <span className="text-xs font-bold text-content-secondary">Upload Lab Printout</span>
                                  <span className="mt-1 text-[11px] text-content-faint">Attach CBC, chemistry, or X-ray photo</span>
                                  <input
                                    type="file"
                                    className="sr-only"
                                    accept="image/*"
                                    disabled={isSavingPatient || pendingImages > 0 || aiExtracting}
                                    onChange={async e => {
                                      const file = e.target.files?.[0];
                                      if (!file) return;
                                      const input = e.target;
                                      await handleLabDraftImageUpload(file);
                                      input.value = '';
                                    }}
                                  />
                                </label>
                              )}
                            </div>

                            <div className="min-w-0 space-y-3 md:col-span-2">
                              {currentDossierPatient && (
                                <LabPrintoutAIAssist
                                  key={`${clinicId ?? ''}::${currentDossierPatient.id}::${labDraft.lab.id}`}
                                  clinicId={clinicId ?? ''}
                                  patientId={currentDossierPatient.id}
                                  species={currentDossierPatient.species}
                                  aiEnabled={aiEnabled}
                                  online={online}
                                  hasImage={Boolean(labDraft.lab.imageUrl)}
                                  lab={labDraft.lab}
                                  prepareImage={prepareCurrentLabImageForAI}
                                  getIdToken={getFirebaseIdTokenForAI}
                                  onApplyDraft={updater => setLabDraft(prev => {
                                    if (!prev) return prev;
                                    const nextLab = updater(prev.lab);
                                    if (nextLab.testName.trim()) {
                                      labHeaderPanelRef.current = nextLab.testName.trim();
                                    }
                                    return { ...prev, lab: nextLab };
                                  })}
                                  onBusyChange={setAiExtracting}
                                  onImagePrepChange={setLabImagePrep}
                                />
                              )}

                              <label className="vc-label">Findings Summary
                                <input
                                  type="text"
                                  className="vc-input"
                                  value={labDraft.lab.findings ?? ''}
                                  onChange={e => setLabDraft(prev => prev ? { ...prev, lab: { ...prev.lab, findings: e.target.value } } : prev)}
                                  placeholder="Optional findings note"
                                />
                              </label>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button type="button" className="vc-btn" disabled={isSavingPatient || pendingImages > 0}
                              onClick={() => {
                                labDraftImageBlobRef.current = null;
                                setLabImagePrep({ rotateDegrees: 0, cropTopPercent: 0 });
                                setLabPrepPreview(null);
                                setLabDraft(null);
                              }}>Cancel</button>
                            <button type="button" className="vc-btn vc-btn-primary" disabled={!canEdit || isSavingPatient || pendingImages > 0 || aiExtracting}
                              onClick={() => void saveLabDraft()}>Save record</button>
                          </div>
                        </fieldset>
                      )}

                      {(() => {
                        const visibleLabItems = labItems.filter(item =>
                          !(labDraft && labDraft.index >= 0 && Number(item.target.split('-').pop()) === labDraft.index));
                        if (visibleLabItems.length > 0) {
                          return (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                              {visibleLabItems.map(item => {
                                if (item.kind !== 'labs') return null;
                                const idx = Number(item.target.split('-').pop());
                                return (
                                  <DossierLabCard
                                    key={item.target}
                                    lab={item.lab}
                                    id={item.target}
                                    triggerToast={triggerToast}
                                    canEdit={canEdit}
                                    editing={labDraft !== null}
                                    onEdit={() => openEditLabDraft(idx)}
                                    onDelete={() => void deleteLabRecord(idx)}
                                  />
                                );
                              })}
                            </div>
                          );
                        }
                        if (labItems.length === 0 && !labDraft) {
                          return (
                            <p className="rounded-xl border border-outline-soft bg-panel p-4 text-sm text-content-hint">
                              No lab records or pictures yet.
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </section>

                    <section aria-labelledby="medical-visits-title"
                      className={`space-y-3 ${medicalFilter === 'labs' ? 'hidden print:block' : ''}`}>
                      <h4 id="medical-visits-title" className="text-base font-bold text-content-heading">Visit and treatment timeline</h4>
                      {partialHistory && <p role="status" className="vc-note">Visit history is incomplete. More records may be available.</p>}
                      <p className="vc-note">{unlinkedHistoryNote}</p>
                      {focusedConsultation?.view === 'Medical Details' &&
                        !visitItems.some(item => item.kind === 'visits' && item.visit.id === focusVisitId) && focusedVisitStatus}
                      {!partialHistory && visitItems.length === 0 && (
                        <p className="rounded-xl border border-outline-soft bg-panel p-4 text-sm text-content-hint">
                          No visits recorded.
                        </p>
                      )}
                      {visitItems.map(item => item.kind === 'visits' ? (
                        <VisitHistoryCard key={item.target} entry={item.visit} id={item.target} patient={currentDossierPatient}
                          billingReversed={reversedVisitIds.has(item.visit.id)}
                          onChangeVisit={canEdit ? (visit, change) => onChangeConsultation(currentDossierPatient, visit, change) : undefined}
                          onReturnStock={canEdit && onReturnVisitStock ? visit => onReturnVisitStock(currentDossierPatient, visit) : undefined}
                          onReviewBilling={() => openConsultationView('Billing', item.visit)}
                          onOpenBilling={() => changeDossierView('Billing')}
                          onOpenPrescription={visit => setPrescriptionTarget({ visit })} />
                      ) : null)}
                      {online && !isDemo && (linkedVisits.status.hasMore || linkedVisits.status.error) && (
                        <PageControls label="visits" status={linkedVisits.status} onLoad={linkedVisits.load} />
                      )}
                    </section>
                  </>;
                })()}
              </section>

              <section aria-labelledby="dossier-billing-title" className={`space-y-4 ${dossierView !== 'Billing' ? 'hidden print:block' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 id="dossier-billing-title" tabIndex={-1} className="text-lg font-bold">Billing</h3>
                  <div className="flex flex-wrap gap-2 print:hidden">
                    <button
                      type="button"
                      className="vc-btn vc-btn-sm"
                      disabled={exportingStatement}
                      onClick={async () => {
                        if (!currentDossierPatient || exportingStatement) return;
                        setExportingStatement(true);
                        try {
                          const entries: BillingEntry[] = [];
                          if (canEdit) {
                            let cursor: BillingCursor | undefined;
                            for (let pageCount = 0; pageCount < 40; pageCount++) {
                              const page = await billingGateway.history(currentDossierPatient.id, cursor);
                              entries.push(...page.entries);
                              if (!page.next) break;
                              cursor = page.next;
                            }
                          }
                          printBillingStatementDocument({
                            clinicName,
                            letterhead: clinicLetterhead,
                            patient: currentDossierPatient,
                            entries,
                            pendingCharges: billingItems.map(({ visit, charge }) => ({
                              label: visitLabel(visit),
                              date: visitDateLabel(visit),
                              amountMinor: charge.amountMinor,
                            })),
                            statementDate: formatRxDate(),
                          });
                        } catch (error) {
                          console.error('[Billing] Print statement failed:', error);
                          triggerToast('Could not prepare the billing statement.');
                        } finally {
                          setExportingStatement(false);
                        }
                      }}
                    >
                      <Printer className="h-4 w-4" aria-hidden="true" /> Print Statement
                    </button>
                    <button
                      type="button"
                      className="vc-btn vc-btn-sm vc-btn-primary"
                      disabled={exportingStatement}
                      onClick={async () => {
                        if (!currentDossierPatient || exportingStatement) return;
                        setExportingStatement(true);
                        try {
                          const entries: BillingEntry[] = [];
                          if (canEdit) {
                            let cursor: BillingCursor | undefined;
                            for (let pageCount = 0; pageCount < 40; pageCount++) {
                              const page = await billingGateway.history(currentDossierPatient.id, cursor);
                              entries.push(...page.entries);
                              if (!page.next) break;
                              cursor = page.next;
                            }
                          }
                          await exportBillingStatementPdf({
                            clinicName,
                            letterhead: clinicLetterhead,
                            patient: currentDossierPatient,
                            entries,
                            pendingCharges: billingItems.map(({ visit, charge }) => ({
                              label: visitLabel(visit),
                              date: visitDateLabel(visit),
                              amountMinor: charge.amountMinor,
                            })),
                            statementDate: formatRxDate(),
                          });
                          triggerToast('Billing statement PDF exported.');
                        } catch (error) {
                          console.error('[Billing] Export statement PDF failed:', error);
                          triggerToast('Could not export the billing statement PDF.');
                        } finally {
                          setExportingStatement(false);
                        }
                      }}
                    >
                      {exportingStatement ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                      Export Statement PDF
                    </button>
                  </div>
                </div>
                <section aria-labelledby="dossier-pending-title" className="space-y-3 rounded-xl border border-outline-soft bg-panel p-4">
                  <h4 id="dossier-pending-title" className="text-sm font-bold">Pending visit charges</h4>
                  {focusedConsultation?.view === 'Billing' && !billingItems.some(({ visit }) => visit.id === focusVisitId) && focusedVisitStatus}
                  {partialPending && <p role="status" className="text-sm text-content-hint">Pending visit charges may be incomplete.</p>}
                  {!billingItems.length && !partialPending && <p className="text-sm text-content-hint">No pending visit charges.</p>}
                  {billingItems.map(({ visit }) => (
                    <div key={visit.id} id={billingVisitTarget(visit)} tabIndex={-1} role="group" aria-labelledby={`${billingVisitTarget(visit)}-title`}
                      className="rounded-xl border border-outline-soft p-3">
                      <h5 id={`${billingVisitTarget(visit)}-title`} className="text-sm font-bold">{visitLabel(visit)}</h5>
                      <p className="text-xs text-content-hint">{visitDateLabel(visit)}</p>
                      <button type="button" className="vc-btn vc-btn-sm mt-2"
                         onClick={() => openConsultationView('Medical Details', visit)}>Open visit</button>
                       <ConsultationActions patient={currentDossierPatient} visit={visit} billingOnly
                         onChangeVisit={canEdit ? (entry, change) => onChangeConsultation(currentDossierPatient, entry, change) : undefined} />
                    </div>
                  ))}
                  {online && !isDemo && (pendingVisits.status.hasMore || pendingVisits.status.error) &&
                    <PageControls label="pending charges" status={pendingVisits.status} onLoad={pendingVisits.load} />}
                </section>
                <WorkspacePatientBilling key={currentDossierPatient.id} patient={currentDossierPatient}
                  inventory={inventory} canEdit={canEdit} gateway={billingGateway}
                  catalogPageStatus={catalogPageStatus} onLoadCatalog={onLoadCatalog} />
                <HouseholdSummaryCard
                  patient={currentDossierPatient}
                  siblings={findHouseholdPatients(currentDossierPatient, patients)}
                  onSelectPet={pet => openDossier(pet)}
                />
              </section>

              <section aria-labelledby="dossier-profile-title" className={`space-y-4 ${dossierView !== 'Profile' ? 'hidden print:block' : ''}`}>
                <h3 id="dossier-profile-title" className="text-lg font-bold">Profile</h3>
              {isEditing && editForm ? (
                // ==========================================
                // --- EDIT MODE VIEW ---
                // ==========================================
                <fieldset disabled={!canEdit || isSavingPatient} className="space-y-6 animate-in fade-in duration-200">
                  {/* Patient Profile Picture Editor */}
                <div className="bg-panel rounded-2xl p-5 border border-outline-soft shadow-sm space-y-4">
                  <h3 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-2">
                    <PawPrint className="w-4 h-4" />
                    Patient Profile Picture
                  </h3>

                  <div className="flex items-center gap-4">
                    <div className="w-24 h-24 rounded-2xl border border-outline-soft bg-panel-subtle overflow-hidden flex items-center justify-center shrink-0">
                      {editForm.profilePicture || editForm.pictures?.[0] ? (
                        <StoredImage
                          value={editForm.profilePicture || editForm.pictures?.[0]}
                          alt={`${editForm.name} profile`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <PawPrint className="w-10 h-10 text-slate-300" />
                      )}
                    </div>

                    <div className="flex-1 space-y-2">
                      <input
                        type="file"
                        id="editPatientProfilePictureUpload"
                        accept="image/*"
                        className="hidden"
                        disabled={isSavingPatient || pendingImages > 0}
                        onChange={handleEditProfilePictureUpload}
                      />

                      <label
                        htmlFor="editPatientProfilePictureUpload"
                        className="vc-btn vc-btn-primary cursor-pointer text-xs"
                      >
                        <PlusCircle className="w-4 h-4" />
                        {editForm.profilePicture || editForm.pictures?.[0]
                          ? 'Change Profile Picture'
                          : 'Upload Profile Picture'}
                      </label>

                      {(editForm.profilePicture || editForm.pictures?.[0]) && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditForm(prev =>
                              prev ? { ...prev, profilePicture: '', pictures: [] } : prev
                            );
                          }}
                          className="ml-2 inline-flex items-center justify-center gap-2 bg-danger-wash hover:bg-danger-tint text-danger-icon border border-danger-stroke text-xs font-bold px-4 py-2.5 rounded-xl transition-all"
                        >
                          <Trash2 className="w-4 h-4" />
                          Remove
                        </button>
                      )}

                      <p className="text-[10px] text-content-faint font-medium">
                        This image appears in the patient directory and clinical dossier after saving.
                        {!imageStorageConfigured() &&
                          ' Cloud image storage is not configured, so the photo stays inside the patient record.'}
                      </p>
                    </div>
                  </div>
                </div>
                  {/* TOP: Core Demographics & Owner Details */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <div className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm md:col-span-1 space-y-4">
                      <h4 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-1.5 mb-2">
                        <PawPrint className="w-4 h-4 text-content-faint" /> Patient Info
                      </h4>
                      <div>
                         <label htmlFor="dossier-edit-name" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Name</label>
                         <input id="dossier-edit-name" {...profileFieldError('name')} type="text" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-sm font-bold text-content-title outline-none" value={editForm.name} onChange={e => handleEditChange('name', e.target.value)} />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                         <div>
                          <label htmlFor="dossier-edit-species" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Species</label>
                          <select id="dossier-edit-species" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none" value={editForm.species} onChange={e => handleEditChange('species', e.target.value)}>
                            <option value="Canine">Canine</option>
                            <option value="Feline">Feline</option>
                            <option value="Avian">Avian</option>
                            <option value="Exotic">Exotic</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-breed" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Breed</label>
                          <input id="dossier-edit-breed" type="text" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none" value={editForm.breed} onChange={e => handleEditChange('breed', e.target.value)} />
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-weight" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Weight (kg)</label>
                          <input id="dossier-edit-weight" {...profileFieldError('weight')} type="number" step="0.1" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none" value={editForm.weight} onChange={e => handleEditChange('weight', parseFloat(e.target.value) || 0)} />
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-gender" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Gender</label>
                          <select id="dossier-edit-gender" {...profileFieldError('gender')} className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none" value={editForm.gender} onChange={e => handleEditChange('gender', e.target.value)}>
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                            <option value="Unknown">Unknown</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <BirthDateField
                          id="dossier-edit-birthDate"
                          birthDate={editForm.birthDate || ''}
                          estimated={Boolean(editForm.birthDateEstimated)}
                          disabled={!canEdit || isSavingPatient}
                          errorProps={profileFieldError('birthDate')}
                          onChange={(nextDate, nextEst) =>
                            setEditForm(prev => prev ? {
                              ...prev,
                              birthDate: nextDate || undefined,
                              birthDateEstimated: nextDate ? nextEst : undefined,
                            } : prev)
                          }
                        />
                      </div>
                      <div>
                        <label htmlFor="dossier-edit-status" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Admit Status</label>
                        <select id="dossier-edit-status" {...profileFieldError('status')}
                          aria-describedby={profileError?.field === 'status' ? 'dossier-discharge-help dossier-profile-save-error' : 'dossier-discharge-help'}
                          className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none" value={editForm.status} onChange={e => handleEditChange('status', e.target.value)}>
                          <option value="Waiting">Waiting</option>
                          <option value="In Treatment">In Treatment</option>
                          <option value="Confined">Confined</option>
                          <option value="Ready for Pickup">Ready for Pickup</option>
                          <option value="Discharged">Discharged</option>
                        </select>
                        <p id="dossier-discharge-help" className="mt-1 text-xs text-content-hint">
                          Choose Discharged to remove the patient from the active directory and retain their history.
                        </p>
                      </div>
                      <div>
                        <label htmlFor="dossier-edit-attending-vet" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Attending Veterinarian</label>
                        <select
                          id="dossier-edit-attending-vet"
                          className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-xs font-bold text-content-title outline-none"
                          value={editForm.attendingVetId || ''}
                          onChange={e => {
                            const nextId = e.target.value;
                            if (!nextId) {
                              setEditForm(prev => {
                                if (!prev) return prev;
                                const next = { ...prev };
                                delete next.attendingVetId;
                                delete next.attendingVetName;
                                return next;
                              });
                              return;
                            }
                            const found = activeVets.find(vet => vet.id === nextId)
                              ?? (editForm.attendingVetId === nextId && editForm.attendingVetName
                                ? { id: nextId, name: editForm.attendingVetName } : null);
                            if (found) {
                              setEditForm(prev => prev ? { ...prev, attendingVetId: found.id, attendingVetName: found.name } : prev);
                            }
                          }}
                        >
                          <option value="">Unassigned</option>
                          {editForm.attendingVetId && !activeVets.some(vet => vet.id === editForm.attendingVetId) && editForm.attendingVetName && (
                            <option value={editForm.attendingVetId}>{editForm.attendingVetName} (Inactive)</option>
                          )}
                          {activeVets.map(vet => (
                            <option key={vet.id} value={vet.id}>
                              {vet.name}{vet.position ? ` — ${vet.position}` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm md:col-span-2 space-y-4">
                      <h4 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-1.5 mb-2">
                        <User className="w-4 h-4 text-content-faint" /> Owner & Contact Info
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="dossier-edit-guardian" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Authorized Guardian</label>
                          <input id="dossier-edit-guardian" type="text" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-sm font-bold text-content-title outline-none" value={editForm.ownerName} onChange={e => handleEditChange('ownerName', e.target.value)} />
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-phone" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Contact Number</label>
                          <input
                            id="dossier-edit-phone"
                            {...profileFieldError('phone')}
                            type="tel"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-sm font-bold text-content-title outline-none"
                            value={editForm.ownerContact}
                            onChange={e => handleEditChange('ownerContact', sanitizePhoneNumber(e.target.value))}
                          />
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-email" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Email Address</label>
                          <input id="dossier-edit-email" {...profileFieldError('email')} type="email" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-sm font-bold text-content-title outline-none" value={editForm.ownerEmail || ''} onChange={e => handleEditChange('ownerEmail', e.target.value)} />
                        </div>
                        <div>
                          <label htmlFor="dossier-edit-address" className="text-[10px] font-bold text-content-faint uppercase block mb-1">Residence Address</label>
                          <input id="dossier-edit-address" type="text" className="w-full p-2 bg-field-subtle border border-field-outline rounded-lg text-sm font-bold text-content-title outline-none" value={editForm.ownerAddress || ''} onChange={e => handleEditChange('ownerAddress', e.target.value)} />
                        </div>
                      </div>

                      <div className="bg-panel-subtle p-4 rounded-xl border border-hairline flex items-center justify-between mt-4">
                        <div>
                          <p className="text-sm font-black text-content-heading">{patientBalanceDisplay(currentDossierPatient).text}</p>
                          {patientBalanceDisplay(currentDossierPatient).note && <p className="text-xs text-content-hint">{patientBalanceDisplay(currentDossierPatient).note}</p>}
                          <p className="text-xs text-content-hint">Use Patient billing to record payments or correct the balance.</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <ClinicalAlertEditor
                    alerts={editForm.clinicalAlerts ?? []}
                    disabled={!canEdit || isSavingPatient}
                    onChange={nextAlerts => setEditForm(prev => prev ? { ...prev, clinicalAlerts: nextAlerts } : prev)}
                  />

                  {/* SECTION 2: AI SUMMARY (Smart Interpretation) */}
                  {aiEnabled && <div className="bg-gradient-to-br from-purple-950/5 via-indigo-950/5 to-panel-subtle rounded-2xl p-6 border border-feature-stroke/80 shadow-sm space-y-3 relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-1.5 h-full bg-purple-600" />
                    <div className="flex items-center justify-between mb-1">
                      <h4 id="dossier-ai-summary-label" className="text-xs font-bold text-feature-text-max uppercase tracking-wider flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-feature-icon" /> AI Synthesis of Clinical Data
                      </h4>
                      <span className="text-[10px] font-black tracking-widest uppercase bg-feature-wash text-feature-text px-2 py-0.5 rounded border border-feature-stroke">Gemini Output Window</span>
                    </div>
                    <p id="dossier-ai-summary-hint" className="text-xs text-feature-text-deep/60 mb-2">
                      Paste a summary here.{demoLabExtraction && ' Demo extraction inserts example data only and does not analyze the image.'}
                    </p>
                    <textarea 
                      aria-labelledby="dossier-ai-summary-label"
                      aria-describedby="dossier-ai-summary-hint"
                      className="w-full p-4 bg-field-panel/90 border border-feature-stroke rounded-xl text-sm text-content-heading font-medium focus:ring-2 focus:ring-purple-500 outline-none resize-y min-h-[120px] shadow-sm"
                      placeholder="Waiting for AI synthesis of the blood work... (e.g. 'Elevated WBC suggests acute localized infection...')"
                      value={editForm.aiLabSummary || ""}
                      onChange={e => handleEditChange('aiLabSummary', e.target.value)}
                    />
                  </div>}

                  {/* VET NOTES (Private Remarks) */}
                   <div id="dossier-profile-notes" tabIndex={-1} className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm space-y-3">
                    <h4 id="dossier-profile-notes-label" className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-1.5">
                      <Stethoscope className="w-4 h-4 text-content-secondary" /> Vet&apos;s Personal Notes &amp; SOAP
                    </h4>
                    <textarea 
                      aria-labelledby="dossier-profile-notes-label"
                      className="w-full p-4 bg-field-subtle border border-field-outline rounded-xl text-sm font-medium text-content-title focus:ring-2 focus:ring-accent outline-none resize-y min-h-[120px]"
                      placeholder="Attending veterinarian clinical observations, physical exam notes, prognosis, or internal team warnings..."
                      value={editForm.notes !== undefined ? editForm.notes : (editForm.reason || "")}
                      onChange={e => handleEditChange('notes', e.target.value)}
                    />
                  </div>

                </fieldset>
              ) : (
                // ==========================================
                // --- READ-ONLY VIEW ---
                // ==========================================
                <div className="space-y-6 animate-in fade-in duration-200">
                  
                  {/* TOP: Demographics & Owner Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <div className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm flex flex-col items-center text-center">
                      <h4 className="mb-4 self-start text-xs font-bold uppercase tracking-wider text-content-faint">Patient details</h4>
                      <div className="grid grid-cols-2 gap-4 w-full text-left">
                        <div>
                          <span className="text-[10px] text-content-faint font-bold uppercase block">ID Tag</span>
                          <span className="text-xs font-black text-content-heading">{selectedPatient.id}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-content-faint font-bold uppercase block">Current Weight</span>
                          <span className="text-xs font-black text-content-heading">{selectedPatient.weight} kg</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-content-faint font-bold uppercase block">Gender</span>
                          <span className="text-xs font-black text-content-heading">{selectedPatient.gender}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-content-faint font-bold uppercase block">Age / Birth Date</span>
                          <span className="text-xs font-black text-content-heading">
                            {formatPetAge(selectedPatient.birthDate, selectedPatient.birthDateEstimated) || 'Not recorded'}
                            {selectedPatient.birthDate && (
                              <span className="block text-[10px] font-normal text-content-hint">{selectedPatient.birthDate}</span>
                            )}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-content-faint font-bold uppercase block">Admit Status</span>
                          <span className="inline-block text-[10px] bg-brand-wash text-brand-text-strong px-2 py-0.5 rounded font-bold border border-brand-stroke mt-1">{selectedPatient.status}</span>
                        </div>
                      </div>
                      <div className="mt-4 w-full text-left border-t border-hairline pt-3">
                        <span className="text-[10px] text-content-faint font-bold uppercase block">Attending Veterinarian</span>
                        <p className="mt-0.5 text-xs font-bold text-content-heading">{selectedPatient.attendingVetName || 'Unassigned'}</p>
                      </div>
                      {selectedPatient.admissionTypes && selectedPatient.admissionTypes.length > 0 && (
                        <div className="mt-4 w-full text-left">
                          <span className="text-[10px] text-content-faint font-bold uppercase block">Tags</span>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {selectedPatient.admissionTypes.map(tag => (
                              <span key={tag} className="inline-block rounded-md border border-outline-soft bg-panel-subtle px-2 py-0.5 text-[11px] font-semibold text-content-secondary">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm md:col-span-2 space-y-4 flex flex-col justify-between">
                      <div>
                        <h4 className="text-xs font-bold text-content-faint uppercase tracking-wider flex items-center gap-1.5 mb-3">
                          <User className="w-4 h-4 text-content-faint" /> Certified Owner & Contact Info
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <span className="text-[10px] text-content-faint font-bold uppercase block">Authorized Guardian</span>
                            <p className="text-sm font-bold text-content-title">{selectedPatient.ownerName}</p>
                          </div>
                          <div>
                            <span className="text-[10px] text-content-faint font-bold uppercase block">Contact Number</span>
                            <p className="text-sm font-bold text-content-title">{selectedPatient.ownerContact}</p>
                          </div>
                          <div>
                            <span className="text-[10px] text-content-faint font-bold uppercase block">Email Address</span>
                            <p className="text-sm font-bold text-content-title">{selectedPatient.ownerEmail || "N/A"}</p>
                          </div>
                          <div>
                            <span className="text-[10px] text-content-faint font-bold uppercase block">Residence Address</span>
                            <p className="text-xs font-medium text-content-copy">{selectedPatient.ownerAddress || "No address on file"}</p>
                          </div>
                        </div>
                      </div>

                      <div className="bg-panel-subtle p-4 rounded-xl border border-hairline flex items-center justify-between mt-auto">
                        <div>
                          <p className="text-lg font-black text-content-heading">{patientBalanceDisplay(currentDossierPatient).text}</p>
                          {patientBalanceDisplay(currentDossierPatient).note && <p className="text-xs text-content-hint">{patientBalanceDisplay(currentDossierPatient).note}</p>}
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  {/* AI SUMMARY (Read View) */}
                  {aiEnabled && <div className="bg-gradient-to-br from-purple-900/5 via-indigo-900/5 to-panel-subtle rounded-2xl p-6 border border-feature-stroke/70 shadow-sm space-y-3 relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-1.5 h-full bg-purple-600" />
                    <div className="flex items-center justify-between border-b border-feature-stroke-soft/80 pb-2">
                      <h4 className="text-sm font-bold text-feature-text-max flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-feature-icon" />
                        AI Summary of Clinical Data
                      </h4>
                      <span className="text-[10px] uppercase tracking-widest font-black text-purple-400">Automated Synthesis</span>
                    </div>
                    <p className="text-sm text-content-heading leading-relaxed whitespace-pre-wrap font-medium pt-1">
                      {selectedPatient.aiLabSummary || "No AI synthesis generated for these laboratory panels yet."}
                    </p>
                  </div>}

                  {/* VET NOTES (Read View) */}
                  <div id="dossier-profile-notes" tabIndex={-1} className="bg-panel rounded-2xl p-6 border border-outline-soft shadow-sm space-y-3">
                    <h4 className="text-sm font-bold text-content-heading flex items-center gap-2 border-b border-hairline pb-3">
                      <Stethoscope className="w-5 h-5 text-content-secondary" />
                      Vet&apos;s Personal Notes
                    </h4>
                    <div className="bg-panel-subtle p-4 rounded-xl border border-hairline text-sm text-content-copy font-medium min-h-[60px]">
                      {selectedPatient.notes || selectedPatient.reason ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{selectedPatient.notes || selectedPatient.reason}</p>
                      ) : (
                        <p className="text-content-faint italic">No attending doctor&apos;s remarks or SOAP notes recorded.</p>
                      )}
                    </div>
                  </div>

                </div>
              )}
              </section>
            </div>

            {dossierView === 'Profile' && <div className="shrink-0 border-t border-outline-soft bg-panel p-3 sm:p-4">
              {profileError && isEditing && <p id="dossier-profile-save-error" role="alert" className="mb-2 text-sm text-danger-text-deep">{profileError.message}</p>}
              {isEditing ? (
  <div className="flex w-full flex-wrap items-stretch gap-2">
    <button
      type="button"
      disabled={isSavingPatient || pendingImages > 0}
      onClick={cancelProfileEdit}
      className="vc-btn flex-1"
    >
      Cancel Editing
    </button>

    <button
      type="button"
      disabled={!canEdit || isSavingPatient || pendingImages > 0}
      onClick={async () => {
        if (!editForm) return;
        const cleanedAlerts = sanitizeClinicalAlerts(editForm.clinicalAlerts);
        const payload: PatientRecord = {
          ...editForm,
          ...(cleanedAlerts.length > 0 ? { clinicalAlerts: cleanedAlerts } : { clinicalAlerts: [] }),
          labResults: currentDossierPatient.labResults,
        };
        setProfileError(null);
        setIsSavingPatient(true);
        let saved: boolean;
        try {
          saved = await onUpdatePatient(payload, (message, field) => setProfileError({ message, field }));
        } finally {
          setIsSavingPatient(false);
        }
        if (!saved) return;
        setSelectedPatient(payload);
        setIsEditing(false);
      }}
      className="vc-btn vc-btn-primary flex-1"
    >
      Save Changes to Dossier
    </button>
  </div>
) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button 
                    type="button"
                    disabled={!canEdit}
                    onClick={beginProfileEdit}
                    className="vc-btn vc-btn-primary"
                  >
                    <PawPrint className="w-4 h-4"/> Edit Dossier Details
                  </button>
                  <span className="vc-note">Lab records and pictures are in Medical Details.</span>
                </div>
              )}
            </div>}
          </div>
        </dialog>
      )}
      {prescriptionTarget && currentDossierPatient && (
        <PrescriptionDialog
          clinicName={clinicName}
          letterhead={clinicLetterhead}
          patient={currentDossierPatient}
          visit={prescriptionTarget.visit}
          veterinarians={veterinarians}
          userProfile={userProfile}
          userSignature={userSignature}
          onClose={() => setPrescriptionTarget(null)}
          triggerToast={triggerToast}
        />
      )}
      {dischargeTarget && currentDossierPatient && (
        <DischargeSummaryDialog
          clinicName={clinicName}
          letterhead={clinicLetterhead}
          patient={currentDossierPatient}
          visit={dischargeTarget.visit}
          veterinarians={veterinarians}
          userProfile={userProfile}
          onClose={() => setDischargeTarget(null)}
          triggerToast={triggerToast}
        />
      )}
    </div>
  );
};
