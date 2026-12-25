"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useSyncExternalStore } from 'react';
import { Sparkles } from 'lucide-react';
import type { ClinicLetterhead, InventoryItem, PatientRecord, Consultation, ConsultationDraft, ConsultationChange, StaffMember, UserAccountProfile } from '@/types';
import { listStaff } from '@/lib/payroll';
import { initializeFirebase, dbRef, firestore, restoreFirebaseSession } from '@/lib/firebase';
import { nextPatientId } from '@/lib/patients';
import { useClinicPages } from '@/lib/useClinicPages';
import { PageControls } from '@/components/PageControls';
import { mutateClinicalRecord } from '@/lib/clinical-mutations';
import { acknowledgeBillingPayment, checkBillingReconciliation, commitBilling, loadBillingHistory, loadBillingRecords, loadPaymentReceipt, loadUnconfirmedPayment, type BillingCommit, type BillingOperation, type BillingRecords } from '@/lib/billing';
import { BILLING_DAY_MS, billingDayStartMs } from '@/lib/billing-values';
import { reconcileBillingLedger } from '@/lib/billing-reconciliation';
import { createDemoBilling } from '@/lib/demo-billing';
import { createDemoEndOfDayLoader, loadEndOfDayPage, type ClosePageLoader } from '@/lib/end-of-day';
import type { BillingGateway } from '@/lib/useBilling';
import { getDevicePreference, watchDevicePreference } from '@/lib/offline-device';
import OfflineDeviceSettings from '@/components/OfflineDeviceSettings';
import { AuditLogView } from '@/components/AuditLogView';
import { patientValidationError, patientValidationIssue, inventoryValidationError, type PatientValidationField } from '@/lib/record-validation';
import { confirmDiscardUnsavedDrafts } from '@/lib/unsaved-drafts';
import { createMutationScope } from '@/lib/mutation-scope';
import { useAppointments } from '@/lib/useAppointments';
import { AppointmentsView } from '@/components/AppointmentsView';
import { FollowUpQueue } from '@/components/FollowUpQueue';
import { loadDemoFollowUpPage, loadFollowUpPage, recordFollowUpContact, subscribeFollowUps, type FollowUpCursor, type FollowUpSubscription } from '@/lib/follow-up';
import type { Appointment } from '@/types';
import { inventoryFromDocument, loadClinicScanPage, loadDemoClinicScanPage, loadInventoryCatalogCount, patientFromDocument } from '@/lib/clinic-pages';
import { changeConsultation, saveConsultation } from '@/lib/consultations';
import {
  buildConsultationRecord,
  compareConsultationHistory,
  consultationChangeError,
  consultationValidationError,
  treatmentStockChanges
} from '@/lib/consultation-values';
import { canAutoPostVisitCharge, quoteVisitBilling } from '@/lib/visit-billing-values';
import {
  MAX_PATIENT_DOC_BYTES,
  firestoreDocBytes,
  formatBytes
} from '@/lib/images';
import { LoginScreen } from '@/components/LoginScreen';
import { Sidebar } from '@/components/Sidebar';
import { Header } from '@/components/Header';
import { WorkspaceAssistant } from '@/components/WorkspaceAssistant';
import { assistantEditorTime, matchAssistantReschedule, type AssistantReschedule, type AssistantSchedule } from '@/lib/workspace-assistant';
import { readAssistantRole, watchAssistantRole } from '@/lib/workspace-assistant-access';
import { workspaceAIConfigIdentity, resetWorkspaceAIContext, workspaceAIPreviewAvailable,
  workspaceAIHistoryLimit, planWorkspaceClinicQuery, type ClinicPlanTurn } from '@/lib/workspace-ai';
import { executeClinicQueries, type ClinicQueryReply } from '@/lib/clinic-query';
import { readClinicQuerySource } from '@/lib/clinic-query-client';
import { loadDailyBriefing } from '@/lib/daily-briefing-client';
import type { DailyBriefingOutcome } from '@/lib/daily-briefing';
import { assistantResourceId, type AssistantToolCall } from '@/lib/assistant-tools';
import { assistantToolEndpoint, requestAssistantTool, type AssistantLookup } from '@/lib/assistant-tool-client';
import { DashboardHome, type DaybookPatientReviewItem } from '@/components/DashboardHome';
import { WorkspaceEndOfDayClose } from '@/components/EndOfDayClose';
import { AIClerkDemo } from '@/components/AIClerkDemo';
import { PatientRecordsView } from '@/components/PatientRecordsView';
import { ConsultationHistory } from '@/components/ConsultationHistory';
import { InventoryControlView } from '@/components/InventoryControlView';
import { StockAlerts } from '@/components/StockAlerts';
import { AILaboratoryView } from '@/components/AILaboratoryView';
import { loadUserAccountProfile, saveUserAccountProfile, saveUserSignature, deleteUserSignature } from '@/lib/user-profile';
import { QuickSearchPalette } from '@/components/QuickSearchPalette';
import { SystemSettingsView, type InventoryImportStatus } from '@/components/SystemSettingsView';
import { AccountSettingsView } from '@/components/AccountSettingsView';
import { StaffPayrollView } from '@/components/StaffPayrollView';
import { ClinicWorkspaceScreen } from '@/components/ClinicWorkspaceScreen';
import { ClinicTeamView } from '@/components/ClinicTeamView';
import { confirmClinicMembership, renameClinic, setClinicAIEnabled, setClinicLetterhead, subscribeClinicAI, subscribeClinicLetterhead, subscribeClinicMembership } from '@/lib/clinics';
import { captureClinicRevocation, isClinicAccessRevoked, markClinicAccessRevoked } from '@/lib/clinic-revocation';
import { clearClinicStockReceiptRecovery } from '@/lib/inventory-receipt-recovery';
import { commitStockBilling, createStockCatalogItem, readInventoryLots, returnBilledStock, returnVisitStock, saveStockVisit, usesTrustedInventory } from '@/lib/inventory-lot-client';
import { expiryNoticeCandidates } from '@/lib/inventory-expiry-notices';
import type { InventoryLot } from '@/lib/inventory-lots';
import { isStockedCategory, manilaStockDay } from '@/lib/stock-alert-values';
import type { ClinicMembership, ClinicRole, ClinicSessionUser } from '@/types';

const assistantWorker = process.env.NEXT_PUBLIC_ASSISTANT_TOOLS_URL;
const mobileNavigationQuery = '(width < 48rem)';
// V1 excludes appointment booking and follow-up scheduling from the production
// UI. The views, data and handlers stay in place for staging/QA and later use.
const schedulingUiEnabled = process.env.NEXT_PUBLIC_VETCLOUD_SCHEDULING_DISABLED !== '1';
const filterLabels: Partial<Record<string, string>> = {
  patients: 'Filter loaded records',
  inventory: 'Filter loaded items',
  appointments: 'Filter loaded appointments',
  audit: 'Filter loaded audit events',
};
type WorkspaceShortcut = { kind: 'record-visit'; origin: HTMLButtonElement }
  | { kind: 'booking' } | { kind: 'stock-alerts' } | { kind: 'stock-item'; itemCode: string; seq?: number };
const mobileNavigation = () => typeof window !== 'undefined' ? window.matchMedia?.(mobileNavigationQuery) : undefined;
const subscribeMobileNavigation = (notify: () => void) => {
  const query = mobileNavigation();
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
};

export default function App() {
  const [mutationScope] = useState(createMutationScope);
  // Give React Compiler a primitive snapshot to track in callback dependencies.
  const workspaceGeneration = Number(mutationScope.capture());
  const leaving = useRef(false);
  // Chat history is owned here, keyed by workspace scope + saved AI setup, so a
  // provider/model/key change can never forward the previous setup's turns.
  const clinicQueryHistory = useRef<{ key: string; turns: ClinicPlanTurn[] }>({ key: '', turns: [] });
  const [loggingOut, setLoggingOut] = useState(false);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const smallViewport = useSyncExternalStore(subscribeMobileNavigation, () => mobileNavigation()?.matches ?? false, () => false);
  const mobileMenuOpen = smallViewport && sidebarOpen;
  const mainPane = useRef<HTMLElement>(null);
  const previousTab = useRef(activeTab);
  const navigationFocus = useRef<'module' | 'toggle' | 'find-patient' | null>(null);
  useLayoutEffect(() => {
    const changed = previousTab.current !== activeTab;
    previousTab.current = activeTab;
    const main = mainPane.current;
    if (!main || mobileMenuOpen) return;
    const requested = navigationFocus.current;
    navigationFocus.current = null;
    if (requested === 'find-patient' && activeTab === 'patients') {
      const field = main.querySelector<HTMLInputElement>('input[type="search"]') ??
        main.ownerDocument.getElementById('workspace-search');
      if (field) { field.focus(); return; }
    }
    if (!changed && requested === 'toggle') {
      main.ownerDocument.getElementById('workspace-navigation-toggle')?.focus();
      return;
    }
    if (!changed && requested !== 'module') return;
    const focused = main.ownerDocument.activeElement;
    if (focused?.closest('[data-workspace-entry]')) return;
    main.scrollTop = 0;
    if (focused?.closest('dialog[open]')) return;
    const heading = [...main.querySelectorAll<HTMLElement>('h1, h2')]
      .find(element => !element.closest('dialog') && element.getClientRects().length);
    if (heading) heading.tabIndex = -1;
    (heading ?? main).focus({ preventScroll: true });
  }, [activeTab, mobileMenuOpen]);
  const [assistantHandoff, setAssistantHandoff] = useState<{ scopeKey: string; proposal: AssistantReschedule } | null>(null);
  const [assistantAccess, setAssistantAccess] = useState<{ workspace: string; role: ClinicRole | null; version: number } | null>(null);
  const assistantAccessRef = useRef<typeof assistantAccess>(null);
  const assistantAccessVersion = useRef(0);
  const assistantCurrent = useRef<{ scopeKey: string; schedule: AssistantSchedule } | null>(null);
  const closeMobileNavigation = () => {
    navigationFocus.current = 'toggle';
    setSidebarOpen(false);
  };
  useLayoutEffect(() => {
    const doc = mainPane.current?.ownerDocument;
    if (!mobileMenuOpen) return;
    const navigation = doc?.getElementById('workspace-navigation');
    (navigation?.querySelector<HTMLElement>('[aria-current="page"]') ?? navigation?.querySelector('button'))?.focus();
  }, [mobileMenuOpen]);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [listReplaced, setListReplaced] = useState(false);
  const [shortcut, setShortcut] = useState<{ scope: string; action: WorkspaceShortcut } | null>(null);
  const [patientToOpen, setPatientToOpen] = useState<PatientRecord | null>(null);
  const [patientJumpSeq, setPatientJumpSeq] = useState(0);
  const [patientDossierView, setPatientDossierView] = useState<'Overview' | 'Medical Details' | 'Billing' | 'Profile' | null>(null);
  const [treatmentLink, setTreatmentLink] = useState<{
    patientId: string; appointmentId: string; occurredAt: string;
  } | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentClinicId, setCurrentClinicId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [sessionUser, setSessionUser] = useState<ClinicSessionUser | null>(null);
  const [currentClinicName, setCurrentClinicName] = useState('');
  const [currentClinicRole, setCurrentClinicRole] = useState<ClinicRole | null>(null);
  const [inviteClinicId, setInviteClinicId] = useState('');
  const [inviteId, setInviteId] = useState('');
  const [clinicAI, setClinicAI] = useState<{ clinicId: string; enabled: boolean } | null>(null);
  const [lotWorkspace, setLotWorkspace] = useState<string | null>(null);
  const [dashboardLots, setDashboardLots] = useState<{ key: string; lots: Record<string, InventoryLot[]> } | null>(null);
  const [demoAddedPatients, setDemoAddedPatients] = useState<{ patientId: string; addedAtMs: number }[]>([]);
  const [daybookReviewVersion, setDaybookReviewVersion] = useState(0);
  const [daybookReview, setDaybookReview] = useState<{
    scope: string;
    items: DaybookPatientReviewItem[];
    busy: boolean;
    error: string;
    partial: boolean;
  }>({ scope: '', items: [], busy: false, error: '', partial: false });
  const [demoAIEnabled, setDemoAIEnabled] = useState(false);
  const [demoLetterhead, setDemoLetterhead] = useState<ClinicLetterhead>({
    address: 'Macaria Ave, Pacita Complex 3B',
    phone: '09152425619 and 09338742479',
    email: 'binananimalclinicagc@gmail.com',
  });
  const [loadedLetterhead, setLoadedLetterhead] = useState<{ clinicId: string; letterhead: ClinicLetterhead } | null>(null);
  const [demoUserProfile, setDemoUserProfile] = useState<UserAccountProfile>({});
  const [loadedUserProfile, setLoadedUserProfile] = useState<{ uid: string; profile: UserAccountProfile } | null>(null);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const demoBilling = useRef<ReturnType<typeof createDemoBilling> | null>(null);
  const pendingBilling = useRef(new Map<string, BillingOperation>());
  const [online, setOnline] = useState(true);
  const [deviceNotice, setDeviceNotice] = useState('');
  const [inventoryImport, setInventoryImport] = useState<(InventoryImportStatus & { scope: string }) | null>(null);
  const importInFlight = useRef<string | null>(null);
  const canChangeRecords = currentClinicId === 'demo-clinic' ||
    (online && currentClinicRole !== null);
  const canOpenClose = !!currentClinicId && !!sessionUser && (currentClinicId === 'demo-clinic'
    || currentClinicRole !== null);
  const canReadClinic = !!currentClinicId && !!sessionUser && (currentClinicId === 'demo-clinic' || currentClinicRole !== null);
  const clinicScanOnline = currentClinicId === 'demo-clinic' || online;
  const clinicScanKey = `${currentClinicId}:${sessionUser?.uid ?? ''}:${workspaceGeneration}:${clinicScanOnline}`;
  const lotsEnabled = lotWorkspace === clinicScanKey;
  useEffect(() => {
    if (!currentClinicId || !sessionUser?.uid || !canReadClinic || !online) return;
    let active = true;
    usesTrustedInventory(currentClinicId, { uid: sessionUser.uid, assertWorkspace() {
      if (!active) throw new Error('Inventory access changed.');
    } }).then(enabled => { if (active) setLotWorkspace(enabled ? clinicScanKey : null); })
      .catch(() => { if (active) setLotWorkspace(null); });
    return () => { active = false; };
  }, [currentClinicId, sessionUser?.uid, canReadClinic, online, clinicScanKey]);
  const workspaceKey = JSON.stringify([currentClinicId, sessionUser?.uid, workspaceGeneration]);
  const activeShortcut = shortcut?.scope === workspaceKey ? shortcut.action : undefined;
  if (shortcut && (!activeShortcut || (activeShortcut.kind === 'record-visit' && !canChangeRecords))) {
    setShortcut(null);
  }
  const aiAvailable = process.env.NEXT_PUBLIC_VETCLOUD_AI_DISABLED !== '1';
  const aiEnabled = aiAvailable && (currentClinicId === 'demo-clinic'
    ? demoAIEnabled
    : clinicAI?.clinicId === currentClinicId && clinicAI.enabled);
  const isDemoWorkspace = currentClinicId === 'demo-clinic';
  const assistantWorkspace = JSON.stringify([currentClinicId, sessionUser?.uid, currentClinicRole, workspaceGeneration]);
  const shouldWatchAssistant = aiEnabled && canReadClinic && !isDemoWorkspace;
  const verifiedAccess = shouldWatchAssistant && assistantAccess?.workspace === assistantWorkspace ? assistantAccess : null;
  if (assistantAccess && !verifiedAccess) setAssistantAccess(null);
  const assistantAllowed = aiEnabled && canReadClinic && (isDemoWorkspace || !!verifiedAccess?.role);
  const assistantCanEdit = assistantAllowed && canChangeRecords;
  const assistantScopeKey = `${assistantWorkspace}:${verifiedAccess?.version ?? 0}`;
  const assistantReview = schedulingUiEnabled && activeTab === 'appointments' && assistantCanEdit &&
    assistantHandoff?.scopeKey === assistantScopeKey ? assistantHandoff.proposal : undefined;
  if (assistantHandoff && !assistantReview) setAssistantHandoff(null);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const assistantUid = sessionUser?.uid;
  useEffect(() => {
    if (!shouldWatchAssistant || !currentClinicId || !assistantUid) return;
    let active = true, stop: (() => void) | undefined;
    const publish = (role: ClinicRole | null) => {
      if (!active || !mutationScope.isCurrent(workspaceGeneration)) return;
      if (assistantAccessRef.current?.workspace === assistantWorkspace && assistantAccessRef.current.role === role) return;
      const access = { workspace: assistantWorkspace, role, version: ++assistantAccessVersion.current };
      assistantAccessRef.current = access;
      setAssistantAccess(access);
    };
    void watchAssistantRole(currentClinicId, assistantUid, publish).then(unsubscribe => {
      if (active) stop = unsubscribe;
      else unsubscribe();
    }).catch(() => publish(null));
    return () => { active = false; assistantAccessRef.current = null; stop?.(); };
  }, [shouldWatchAssistant, currentClinicId, assistantUid, assistantWorkspace, workspaceGeneration, mutationScope]);

  const [loadedClinicVets, setLoadedClinicVets] = useState<{ clinicId: string; vets: StaffMember[] }>({ clinicId: '', vets: [] });
  useEffect(() => {
    if (!currentClinicId || !canReadClinic || currentClinicId === 'demo-clinic' || !online) return;
    let active = true;
    const captured = mutationScope.capture();
    void listStaff(currentClinicId)
      .then(roster => {
        if (!active || !mutationScope.isCurrent(captured)) return;
        setLoadedClinicVets({ clinicId: currentClinicId, vets: roster.filter(member => member.kind === 'veterinarian') });
      })
      .catch(() => { /* Keep last loaded roster if offline or unavailable */ });
    return () => { active = false; };
  }, [currentClinicId, canReadClinic, online, activeTab, workspaceGeneration, mutationScope]);
  const clinicVets: StaffMember[] = !currentClinicId || !canReadClinic
    ? []
    : currentClinicId === 'demo-clinic'
      ? [
        { id: 'demo-vet-1', name: 'Dr. Ana Reyes', kind: 'veterinarian', position: 'Senior Veterinarian', active: true, prcLicense: '4604' },
        { id: 'demo-vet-2', name: 'Dr. Marco Lim', kind: 'veterinarian', position: 'Associate Veterinarian', active: true, prcLicense: '5198' },
      ]
      : loadedClinicVets.clinicId === currentClinicId ? loadedClinicVets.vets : [];
  const clinicLetterhead: ClinicLetterhead = currentClinicId === 'demo-clinic'
    ? demoLetterhead
    : loadedLetterhead?.clinicId === currentClinicId
      ? loadedLetterhead.letterhead
      : { address: '', phone: '', email: '' };
  const userProfile: UserAccountProfile = sessionUser?.isDemo
    ? { displayName: sessionUser.displayName, ...demoUserProfile }
    : sessionUser?.uid && loadedUserProfile?.uid === sessionUser.uid
      ? { displayName: sessionUser.displayName, ...loadedUserProfile.profile }
      : { displayName: sessionUser?.displayName ?? '' };
  const userSignature: string | null = userProfile.signatureDataUrl ?? null;

  useEffect(() => {
    if (!isAuthenticated || !sessionUser?.uid || sessionUser.isDemo || !online) return;
    let cancelled = false;
    const uid = sessionUser.uid;
    loadUserAccountProfile(uid)
      .then(profile => { if (!cancelled) setLoadedUserProfile({ uid, profile }); })
      .catch(error => console.error('[Account] Could not load user profile:', error));
    return () => { cancelled = true; };
  }, [isAuthenticated, sessionUser?.uid, sessionUser?.isDemo, online]);

  // Global Ctrl+K / Cmd+K (and `/` outside form inputs) to open Quick Jump search.
  useEffect(() => {
    if (!isAuthenticated || !currentClinicId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuickSearchOpen(prev => !prev);
        return;
      }
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
        if (document.querySelector('dialog[open]')) return;
        event.preventDefault();
        setQuickSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAuthenticated, currentClinicId]);

  useEffect(() => {
    if (!isAuthenticated || !currentClinicId || currentClinicId === 'demo-clinic' || !online) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    subscribeClinicLetterhead(
      currentClinicId,
      letterhead => { if (!cancelled) setLoadedLetterhead({ clinicId: currentClinicId, letterhead }); },
      error => console.error('[Clinic] Could not listen to clinic letterhead:', error),
    ).then(stop => {
      if (cancelled) stop();
      else unsubscribe = stop;
    }).catch(error => console.error('[Clinic] Could not load clinic letterhead:', error));
    return () => { cancelled = true; unsubscribe?.(); };
  }, [isAuthenticated, currentClinicId, online]);

  // A different workspace/account must not inherit the previous chat context.
  useEffect(() => { resetWorkspaceAIContext(); }, [assistantScopeKey]);

  useEffect(() => {
    if (getDevicePreference() !== 'trusted') return;
    let active = true;
    const scope = mutationScope;
    const captured = scope.capture();
    void restoreFirebaseSession().then(user => {
      if (!active || !user || !scope.isCurrent(captured)) return;
      scope.invalidate();
      setSessionUser({ uid: user.uid, email: user.email || '', displayName: user.displayName || user.email || 'Staff' });
      setCurrentUser(user.displayName || user.email || 'Staff');
      setIsAuthenticated(true);
    }).catch(() => {
      if (active && scope.isCurrent(captured)) setDeviceNotice('Could not restore this device session. Sign in online or clear device data.');
    });
    return () => { active = false; };
  }, [mutationScope]);

  useEffect(() => {
    const scope = mutationScope;
    return () => { scope.invalidate(); };
  }, [mutationScope]);

  useEffect(() => {
    if (!aiAvailable || !isAuthenticated || !currentClinicId || currentClinicId === 'demo-clinic') return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    subscribeClinicAI(
      currentClinicId,
      enabled => { if (!cancelled) setClinicAI({ clinicId: currentClinicId, enabled }); },
      error => {
        console.error('[Clinic] Could not listen to AI settings:', error);
        if (!cancelled) setClinicAI({ clinicId: currentClinicId, enabled: false });
      }
    ).then(stop => {
      if (cancelled) stop();
      else unsubscribe = stop;
    }).catch(error => console.error('[Clinic] Could not load AI settings:', error));
    return () => { cancelled = true; unsubscribe?.(); };
  }, [aiAvailable, isAuthenticated, currentClinicId]);

  // --- RECONCILED IN-MEMORY STATE FOR TEAM PRESENTATION ---
  const [patients, setPatients] = useState<PatientRecord[]>([
    { 
      id: 'PAT-00101', name: 'Dobby', species: 'Canine', breed: 'Pomeranian', gender: 'Male', 
      ownerName: 'Kiel Dizon', ownerContact: '0917-123-4567', ownerEmail: 'kiel@example.com', 
      ownerAddress: '123 San Vicente St., Biñan, Laguna',
      weight: 4.2, admissionTypes: ['Medical Checkup'], reason: 'Lethargy and loss of appetite since yesterday.', 
      balance: 1500, status: 'In Treatment',
      pictures: [
        'https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&q=80&w=400',
        'https://images.unsplash.com/photo-1576091160550-2173dba999ef?auto=format&fit=crop&q=80&w=400'
      ],
      labResults: [
        {
          id: 'LAB-901',
          date: '06/22/2026',
          testName: 'Complete Blood Count (CBC)',
          findings: 'Mild anemia indicated by slightly low HGB. WBC count elevated suggesting active immunological response to minor inflammation.',
          metrics: { 'WBC': '18.5 10^9/L (High)', 'RBC': '4.8 10^12/L (Low)', 'HGB': '9.8 g/dL (Low)', 'PLT': '190 10^9/L (Normal)' }
        }
      ]
    },
    { 
      id: 'PAT-00102', name: 'Max', species: 'Canine', breed: 'Golden Retriever', gender: 'Male', 
      ownerName: 'Sarah Cruz', ownerContact: '0918-987-6543', ownerEmail: 'sarah.cruz@gmail.com',
      ownerAddress: 'Block 5 Lot 2, South Springs Subdivision, Biñan',
      weight: 31.5, admissionTypes: ['Grooming'], reason: 'Full grooming package, short trim.', 
      balance: 0, status: 'Ready for Pickup',
      pictures: ['https://images.unsplash.com/photo-1552053831-71594a27632d?auto=format&fit=crop&q=80&w=400'],
      labResults: []
    },
    { 
      id: 'PAT-00103', name: 'Luna', species: 'Feline', breed: 'Persian', gender: 'Female', 
      ownerName: 'Miguel Santos', ownerContact: '0920-555-8888', ownerEmail: 'miggy@example.com',
      ownerAddress: '22 Laurel St., Canlalay, Biñan',
      weight: 3.8, admissionTypes: ['Surgery', 'Confinement'], reason: 'Spaying procedure and post-op care.', 
      balance: 4500, status: 'Confined',
      pictures: [
        'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&q=80&w=400',
        'https://images.unsplash.com/photo-1559757175-5700dde675bc?auto=format&fit=crop&q=80&w=400'
      ],
      labResults: [
        {
          id: 'LAB-902',
          date: '06/20/2026',
          testName: 'Pre-Anesthetic Chemistry Profile',
          findings: 'Kidney and liver values are well within baseline ranges. Patient is safe for systemic general anesthesia.',
          metrics: { 'ALT': '45 U/L (Normal)', 'ALKP': '112 U/L (Normal)', 'BUN': '18 mg/dL (Normal)', 'CREA': '1.1 mg/dL (Normal)' }
        }
      ]
    },
  ]);

  const [inventory, setInventory] = useState<InventoryItem[]>([
    { itemCode: 'ITM-00140', itemName: 'Vetmedin Vet', category: 'Medicine', stock: 25, buyingPrice: 210.00, sellingPrice: 350.00, threshold: 10 },
    { itemCode: 'ITM-00141', itemName: '3 Way Test (CPV/CCV/GIA)', category: 'Medicine', stock: 2, buyingPrice: 350.00, sellingPrice: 500.00, threshold: 10 },
    { itemCode: 'ITM-00142', itemName: 'Amoxicillin Clavulanate', category: 'Medicine', stock: 5, buyingPrice: 8.50, sellingPrice: 15.00, threshold: 15 },
    { itemCode: 'ITM-00143', itemName: 'Pet Metro multivitamins gel', category: 'Supplies', stock: 18, buyingPrice: 140.00, sellingPrice: 220.00, threshold: 5 },
    { itemCode: 'ITM-00144', itemName: 'Meloxivet Oral Suspension', category: 'Medicine', stock: 12, buyingPrice: 520.00, sellingPrice: 800.00, threshold: 4 },
    { itemCode: 'SRV-00101', itemName: 'Professional Fee', category: 'Service', stock: 999, buyingPrice: 0, sellingPrice: 500.00, threshold: 0 },
    { itemCode: 'SRV-00102', itemName: 'Tumor Removal (Large)', category: 'Service', stock: 999, buyingPrice: 0, sellingPrice: 15000.00, threshold: 0 }
  ]);

  const [consultations, setConsultations] = useState<Consultation[]>([
    { id: 'SOAP-00010', patientId: 'PAT-00101', date: '06/22/2026', client: 'Kiel Dizon', patient: 'Dobby', type: 'Consultation', status: 'Draft', notes: 'Patient showing leg discomfort. Scheduled diagnostic test scans.' },
    { id: 'SOAP-00011', patientId: 'PAT-00102', date: '06/21/2026', client: 'Sarah Cruz', patient: 'Max', type: 'Vaccination', status: 'Completed', notes: 'Annual 5-in-1 booster vaccine administered.' },
    { id: 'SOAP-00012', date: '06/20/2026', client: 'Miguel Santos', patient: 'Luna', type: 'Lab Test', status: 'Draft', notes: 'CBC requested to assess high body temperature.' },
  ]);

  useEffect(() => {
    const clinicId = currentClinicId;
    const uid = sessionUser?.uid;
    if (!isAuthenticated || !clinicId || clinicId === 'demo-clinic' || !uid) return;
    let active = true;
    let revoked = false;
    let release: (() => void) | undefined;
    void subscribeClinicMembership(clinicId, uid, () => {
      if (!active || revoked) return;
      revoked = true;
      mutationScope.invalidate();
      try { markClinicAccessRevoked(uid, clinicId); } catch { /* Marker persistence must not interrupt teardown. */ }
      for (const key of [...pendingBilling.current.keys()]) {
        if (pendingBilling.current.get(key)?.clinicId === clinicId) pendingBilling.current.delete(key);
      }
      try { clearClinicStockReceiptRecovery(clinicId); } catch { /* Continue teardown if receipt storage is unavailable. */ }
      setPatients([]);
      setInventory([]);
      setConsultations([]);
      setCurrentClinicId(null);
      setCurrentClinicName('');
      setCurrentClinicRole(null);
      setCurrentUser(`${sessionUser.displayName} (${sessionUser.email})`);
      setActiveTab('dashboard');
      setSidebarOpen(false);
      setShortcut(null);
      setPatientToOpen(null);
      setPatientDossierView(null);
      setTreatmentLink(null);
      setSearchQuery('');
      setInviteClinicId('');
      setInviteId('');
      setClinicAI(null);
      setLotWorkspace(null);
      setDashboardLots(null);
      setInventoryImport(null);
      setSuccessToast('Your access to this clinic was removed. Choose another clinic or ask the owner for a new invitation.');
      window.setTimeout(() => setSuccessToast(null), 4000);
    }, error => {
      // Temporary connectivity and listener errors must not revoke access.
      console.error('[Clinic] Could not watch membership access:', error);
    }).then(stop => {
      if (active) release = stop;
      else stop();
    }).catch(error => {
      console.error('[Clinic] Could not start membership access watch:', error);
    });
    return () => { active = false; release?.(); };
  }, [isAuthenticated, currentClinicId, sessionUser, mutationScope]);

  // --- TRIGGER FLOATING TOAST ---
  const triggerToast = (msg: string) => {
    setSuccessToast(msg);
    setTimeout(() => {
      setSuccessToast(null);
    }, 4000);
  };
  const notifyCurrentWorkspace = (message: string) => {
    if (mutationScope.isCurrent(workspaceGeneration)) triggerToast(message);
  };

  const clinicPages = useClinicPages({
    clinicId: currentClinicId, uid: sessionUser?.uid ?? null, authenticated: isAuthenticated,
    setPatients, setInventory, setConsultations
  });
  const appointments = useAppointments({
    clinicId: schedulingUiEnabled ? currentClinicId : null, uid: sessionUser?.uid ?? null, online, canEdit: canChangeRecords,
    patients, scope: mutationScope, workspaceGeneration,
  });
  const { demoRecords: demoAppointments } = appointments;
  const loadDemoClosePage: ClosePageLoader = useCallback((kind, params) => createDemoEndOfDayLoader({
    entries: demoBilling.current?.allEntries() ?? [], patients, consultations, appointments: demoAppointments(),
  })(kind, params), [consultations, demoAppointments, patients]);
  const followUpUid = sessionUser?.uid ?? '';
  const followUpIsCurrent = useCallback(() => !leaving.current && mutationScope.isCurrent(workspaceGeneration),
    [mutationScope, workspaceGeneration]);
  const clinicScanIsCurrent = () => followUpIsCurrent() && (currentClinicId === 'demo-clinic' || (online && navigator.onLine));
  const expiryCandidates = useMemo(
    () => expiryNoticeCandidates(inventory.filter(item => !item.inventoryRetired), manilaStockDay(new Date())),
    [inventory],
  );
  const expiryCandidateKey = expiryCandidates
    .map(item => `${item.itemCode}:${item.revision ?? 0}:${item.stock}:${item.expiryDate ?? ''}`).join('|');
  useEffect(() => {
    const clinicId = currentClinicId;
    const uid = sessionUser?.uid;
    if (!lotsEnabled || activeTab !== 'dashboard' || !clinicId || !uid || !expiryCandidateKey) return;
    let cancelled = false;
    const load = async () => {
      const next: Record<string, InventoryLot[]> = {};
      const codes = expiryCandidates.map(item => item.itemCode);
      for (let index = 0; index < codes.length; index += 6) {
        if (cancelled || !clinicScanIsCurrent()) return;
        const rows = await Promise.all(codes.slice(index, index + 6).map(async itemCode => {
          try {
            return [itemCode, await readInventoryLots(clinicId, itemCode, { uid, assertWorkspace() {
              if (cancelled || !clinicScanIsCurrent()) throw new Error('Inventory access changed.');
            } }, true)] as const;
          } catch {
            return null;
          }
        }));
        if (cancelled) return;
        for (const row of rows) if (row) next[row[0]] = row[1];
      }
      if (!cancelled && clinicScanIsCurrent()) setDashboardLots({ key: expiryCandidateKey, lots: next });
    };
    void load();
    return () => { cancelled = true; };
    // The candidate key already covers inventory/expiry changes; the current-scope
    // check is intentionally read at fetch time, not as an effect trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, lotsEnabled, currentClinicId, sessionUser?.uid, expiryCandidateKey, workspaceGeneration]);

  useEffect(() => {
    const clinicId = currentClinicId;
    const uid = sessionUser?.uid;
    if (activeTab !== 'dashboard' || !clinicId || !uid || !canReadClinic) return;
    if (clinicId !== 'demo-clinic' && !online) return;
    const scope = workspaceKey;
    let cancelled = false;
    const load = async () => {
      if (clinicId === 'demo-clinic') {
        await Promise.resolve();
        if (cancelled) return;
        const dayStartMs = billingDayStartMs(Date.now());
        const dayEndMs = dayStartMs + BILLING_DAY_MS;
        const byPatient = new Map<string, DaybookPatientReviewItem>();
        const ensure = (patientId: string, fallbackName = ''): DaybookPatientReviewItem => {
          const existing = byPatient.get(patientId);
          if (existing) {
            if (!existing.patientName && fallbackName) existing.patientName = fallbackName;
            return existing;
          }
          const loaded = patients.find(row => row.id === patientId);
          const item: DaybookPatientReviewItem = {
            patientId,
            patientName: loaded?.name || fallbackName || patientId,
            ownerName: loaded?.ownerName || '',
            addedToday: false,
            paymentTotalMinor: 0,
            paymentCount: 0,
            chargeTotalMinor: 0,
            chargeCount: 0,
            latestAtMs: 0,
          };
          byPatient.set(patientId, item);
          return item;
        };
        for (const added of demoAddedPatients) {
          if (added.addedAtMs < dayStartMs || added.addedAtMs >= dayEndMs) continue;
          const item = ensure(added.patientId);
          item.addedToday = true;
          item.latestAtMs = Math.max(item.latestAtMs, added.addedAtMs);
        }
        const entries = demoBilling.current?.allEntries() ?? [];
        const reversedIds = new Set(entries.filter(entry => entry.kind === 'reversal').map(entry => entry.originalEntryId));
        for (const entry of entries) {
          if (reversedIds.has(entry.id)) continue;
          if ((entry.kind === 'payment' || entry.kind === 'unitemized-settlement') && entry.businessDayMs === dayStartMs) {
            const item = ensure(entry.patientId, entry.kind === 'payment' ? entry.patientName : '');
            item.paymentTotalMinor += entry.amountMinor;
            item.paymentCount += 1;
            item.latestAtMs = Math.max(item.latestAtMs, entry.recordedAtMs);
          } else if (entry.kind === 'charge' && entry.recordedAtMs >= dayStartMs && entry.recordedAtMs < dayEndMs) {
            const item = ensure(entry.patientId);
            item.chargeTotalMinor += entry.amountMinor;
            item.chargeCount += 1;
            item.latestAtMs = Math.max(item.latestAtMs, entry.recordedAtMs);
          }
        }
        const items = [...byPatient.values()].sort((a, b) => b.latestAtMs - a.latestAtMs);
        setDaybookReview({ scope, items, busy: false, error: '', partial: false });
        return;
      }
      setDaybookReview(prev => prev.scope === scope
        ? { ...prev, busy: true, error: '' }
        : { scope, items: [], busy: true, error: '', partial: false });
      try {
        const { db, firestore: fs, auth } = await initializeFirebase();
        if (cancelled || !clinicScanIsCurrent() || auth?.currentUser?.uid !== uid) return;
        if (!db || !fs?.collection || !fs?.query || !fs?.getDocs || !fs?.Timestamp) return;
        const dayStartMs = billingDayStartMs(Date.now());
        const dayEndMs = dayStartMs + BILLING_DAY_MS;
        const start = fs.Timestamp.fromMillis(dayStartMs);
        const end = fs.Timestamp.fromMillis(dayEndMs);
        const auditRef = fs.collection(db, 'clinics', clinicId, 'auditEvents');
        const billingRef = fs.collection(db, 'clinics', clinicId, 'billingEntries');
        const PAGE_LIMIT = 50;
        const [auditSnap, paymentSnap, chargeSnap, reversalSnap] = await Promise.all([
          fs.getDocs(fs.query(auditRef, fs.where('time', '>=', start), fs.where('time', '<', end), fs.orderBy('time', 'desc'), fs.limit(PAGE_LIMIT))),
          fs.getDocs(fs.query(billingRef, fs.where('kind', 'in', ['payment', 'unitemized-settlement']), fs.where('businessDayMs', '==', dayStartMs), fs.orderBy('businessDayMs'), fs.limit(PAGE_LIMIT))),
          fs.getDocs(fs.query(billingRef, fs.where('kind', '==', 'charge'), fs.where('recordedAt', '>=', start), fs.where('recordedAt', '<', end), fs.orderBy('recordedAt'), fs.limit(PAGE_LIMIT))),
          fs.getDocs(fs.query(billingRef, fs.where('kind', '==', 'reversal'), fs.where('recordedAt', '>=', start), fs.where('recordedAt', '<', end), fs.orderBy('recordedAt'), fs.limit(PAGE_LIMIT))),
        ]);
        if (cancelled || !clinicScanIsCurrent() || auth?.currentUser?.uid !== uid) return;
        const byPatient = new Map<string, DaybookPatientReviewItem>();
        const ensure = (patientId: string, fallbackName = ''): DaybookPatientReviewItem => {
          const existing = byPatient.get(patientId);
          if (existing) {
            if (!existing.patientName && fallbackName) existing.patientName = fallbackName;
            return existing;
          }
          const item: DaybookPatientReviewItem = {
            patientId,
            patientName: fallbackName,
            addedToday: false,
            paymentTotalMinor: 0,
            paymentCount: 0,
            chargeTotalMinor: 0,
            chargeCount: 0,
            latestAtMs: 0,
          };
          byPatient.set(patientId, item);
          return item;
        };
        for (const doc of auditSnap.docs) {
          const data = doc.data();
          if (data.entityType !== 'patients' || data.action !== 'create' || typeof data.entityId !== 'string' || !data.entityId) continue;
          const timeMs = data.time?.toMillis?.() ?? dayStartMs;
          const item = ensure(data.entityId);
          item.addedToday = true;
          item.latestAtMs = Math.max(item.latestAtMs, timeMs);
        }
        const reversedIds = new Set<string>();
        for (const doc of reversalSnap.docs) {
          const originalId = doc.data().originalEntryId;
          if (typeof originalId === 'string' && originalId) reversedIds.add(originalId);
        }
        for (const doc of paymentSnap.docs) {
          if (reversedIds.has(doc.id)) continue;
          const data = doc.data();
          if (typeof data.patientId !== 'string' || !data.patientId || !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0) continue;
          const timeMs = data.recordedAt?.toMillis?.() ?? data.occurredAtMs ?? dayStartMs;
          const item = ensure(data.patientId, typeof data.patientName === 'string' ? data.patientName : '');
          item.paymentTotalMinor += data.amountMinor;
          item.paymentCount += 1;
          item.latestAtMs = Math.max(item.latestAtMs, timeMs);
        }
        for (const doc of chargeSnap.docs) {
          if (reversedIds.has(doc.id)) continue;
          const data = doc.data();
          if (typeof data.patientId !== 'string' || !data.patientId || !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0) continue;
          const timeMs = data.recordedAt?.toMillis?.() ?? dayStartMs;
          const item = ensure(data.patientId);
          item.chargeTotalMinor += data.amountMinor;
          item.chargeCount += 1;
          item.latestAtMs = Math.max(item.latestAtMs, timeMs);
        }
        const items = [...byPatient.values()].sort((a, b) => b.latestAtMs - a.latestAtMs);
        const partial = auditSnap.size === PAGE_LIMIT || paymentSnap.size === PAGE_LIMIT || chargeSnap.size === PAGE_LIMIT;
        setDaybookReview({ scope, items, busy: false, error: '', partial });
      } catch {
        if (!cancelled && clinicScanIsCurrent()) {
          setDaybookReview(prev => prev.scope === scope
            ? { ...prev, busy: false, error: 'Could not load today’s patient activity. Check your connection.' }
            : { scope, items: [], busy: false, error: 'Could not load today’s patient activity. Check your connection.', partial: false });
        }
      }
    };
    void load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, currentClinicId, sessionUser?.uid, canReadClinic, online, workspaceGeneration, workspaceKey, daybookReviewVersion, demoAddedPatients, patients]);
  const loadFollowUps = useCallback(async (after: FollowUpCursor, endMs: number) => {
    if (!currentClinicId || !followUpUid || !followUpIsCurrent()) throw new Error('Choose a clinic workspace.');
    return currentClinicId === 'demo-clinic' ? loadDemoFollowUpPage(demoAppointments(), endMs, after)
      : loadFollowUpPage({ clinicId: currentClinicId, uid: followUpUid, after, endMs });
  }, [currentClinicId, demoAppointments, followUpIsCurrent, followUpUid]);
  const watchFollowUps = useCallback<FollowUpSubscription>((...args) => {
    if (!currentClinicId || !followUpUid || !followUpIsCurrent()) return Promise.reject(new Error('Choose a clinic workspace.'));
    return subscribeFollowUps({ clinicId: currentClinicId, uid: followUpUid }, ...args);
  }, [currentClinicId, followUpIsCurrent, followUpUid]);

  useEffect(() => watchDevicePreference(change => {
    if (change !== 'wipe' && getDevicePreference() !== 'memory') return;
    leaving.current = true;
    mutationScope.invalidate();
    setIsAuthenticated(false); setSessionUser(null); setCurrentUser(null);
    setCurrentClinicId(null); setCurrentClinicName(''); setCurrentClinicRole(null);
    demoBilling.current = null;
    pendingBilling.current.clear();
    setDemoAddedPatients([]);
    setDaybookReview({ scope: '', items: [], busy: false, error: '', partial: false });
    setPatients([]); setInventory([]); setConsultations([]);
    setPatientToOpen(null); setSearchQuery('');
    setDeviceNotice('Device storage was disabled. Cached-data cleanup requires all other tabs to close. Restart this app after clearing completes.');
  }), [mutationScope]);

  const createQuickPatient = async (
    name: string, 
    species: string, 
    breed: string, 
    gender: 'Male' | 'Female' | 'Unknown',
    ownerName: string, 
    ownerContact: string,
    weight: number,
    admissionTypes: string[],
    reason: string,
    pictures: string[] = [],
    attendingVet?: { id: string; name: string },
    extras?: { birthDate?: string; birthDateEstimated?: boolean }
  ) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) return false;
    const captured = mutationScope.capture();
    if (!canChangeRecords) {
      triggerToast('Clinical changes require an online clinic session.');
      return false;
    }
    // A partial page cannot allocate a sequential ID without collisions.
    const newId = currentClinicId === 'demo-clinic'
      ? nextPatientId(patients) : `PAT-${crypto.randomUUID()}`;
    const newPat: PatientRecord = { 
      id: newId, 
      name, 
      species, 
      breed, 
      gender, 
      ownerName, 
      ownerContact, 
      balance: 0, 
      weight, 
      admissionTypes, 
      reason, 
      status: 'Waiting',
      ...(attendingVet?.id && attendingVet.name ? { attendingVetId: attendingVet.id, attendingVetName: attendingVet.name } : {}),
      ...(extras?.birthDate ? { birthDate: extras.birthDate, birthDateEstimated: Boolean(extras.birthDateEstimated) } : {}),
      pictures,
      labResults: []
    };
    const invalid = patientValidationError(newPat);
    if (invalid) { triggerToast(invalid); return false; }

    // The demo workspace runs offline on purpose. Skipping the write keeps the
    // console clean during a presentation and stops demo records leaking into
    // Firestore if the rules ever allow it.
    if (currentClinicId === 'demo-clinic') {
      setPatients(prev => [newPat, ...prev]);
      setDemoAddedPatients(prev => [{ patientId: newPat.id, addedAtMs: Date.now() }, ...prev]);
      triggerToast(`Successfully admitted ${newPat.name} to the clinic queue.`);
      return newPat;
    }

    try {
      await initializeFirebase();
      if (!mutationScope.isCurrent(captured)) return false;
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) return false;
      console.error('[Firebase Error] Write aborted: Database initialization failed.', e);
      triggerToast('Cloud sync failed. Patient was not saved; please try again.');
      return false;
    }

    if (!dbRef || !firestore) {
      console.error('[Firebase Error] Write aborted: Database is offline.');
      triggerToast('Database unavailable. Patient was not saved; please try again.');
      return false;
    }

    // Firestore caps documents at 1 MiB. Refuse before the write so the admission
    // form stays filled instead of the record being lost on a failed commit.
    const recordBytes = firestoreDocBytes(newPat);
    if (recordBytes > MAX_PATIENT_DOC_BYTES) {
      triggerToast(
        `Patient photos are too large to store (${formatBytes(recordBytes)} of ${formatBytes(MAX_PATIENT_DOC_BYTES)} allowed). Remove a photo and try again.`
      );
      return false;
    }

    try {
      console.log(`[Firebase] Pushing new patient document ${newPat.id} to cloud...`);
      if (!currentClinicId) {
        triggerToast('No clinic workspace detected. Please login again.');
        return false;
      }

      const saved = await mutateClinicalRecord({
        clinicId: currentClinicId, collection: 'patients', id: newPat.id,
        expectedRevision: null, data: newPat, action: 'save'
      });
      console.log(`[Firebase] Successfully committed patient record ${newPat.id} to cloud!`);
      if (!mutationScope.isCurrent(captured)) return false;
      const savedPatient = { ...newPat, revision: saved.revision };
      setPatients(prev => prev.some(row => row.id === newPat.id) ? prev : [savedPatient, ...prev]);
      setDaybookReviewVersion(v => v + 1);
      triggerToast(`Successfully admitted ${newPat.name} to the clinic queue.`);
      return savedPatient;
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) return false;
      console.error('[Firebase Error] Failed to write patient document:', e);
      triggerToast('Cloud save failed. Patient was not saved; please try again.');
      return false;
    }
  };

  // --- ADDITIONAL DATABASE WRITE OPERATIONS ---
  const beginInventoryImport = (fileName: string) => {
    if (!canReadClinic || !canChangeRecords || leaving.current || !mutationScope.isCurrent(workspaceGeneration)
      || importInFlight.current === workspaceKey) return null;
    importInFlight.current = workspaceKey;
    setInventoryImport({ scope: workspaceKey, fileName, message: null });
    return (message: string) => {
      if (importInFlight.current !== workspaceKey) return;
      importInFlight.current = null;
      if (mutationScope.isCurrent(workspaceGeneration)) {
        setInventoryImport({ scope: workspaceKey, fileName, message });
      }
    };
  };

  const createInventoryItem = async (newItem: InventoryItem, csv?: { batchId?: string }) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) throw new Error('Workspace is closing. No changes were started.');
    const captured = mutationScope.capture();
    if (!canChangeRecords) throw new Error('Inventory changes require an online clinic session.');
    const invalid = inventoryValidationError(newItem);
    if (invalid) throw new Error(invalid);
    if (currentClinicId === 'demo-clinic') {
      setInventory(previous => [newItem, ...previous]);
      triggerToast('Inventory item added to the offline demo.');
      return;
    }
    try {
      await initializeFirebase();
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. Reload the active clinic.');
    } catch (e) {
      console.error('[Inventory] init failed', e);
      throw new Error('Database initialization failed.');
    }

    if (!dbRef || !firestore) throw new Error('Database is not connected yet.');
    try {
      console.log('[Inventory] creating item', newItem.itemCode, newItem.itemName);
      if (!currentClinicId) {
        triggerToast('No clinic workspace detected. Please login again.');
        throw new Error('No clinic is selected.');
      }

      // A failed commit response may still save a CSV row. An SDK retry could
      // turn that uncertainty into a same-SKU conflict.
      const trusted = isStockedCategory(newItem.category) && newItem.stock > 0 && await usesTrustedInventory(currentClinicId, billingActor);
      const saved = trusted ? await createStockCatalogItem(currentClinicId, billingActor, newItem, csv?.batchId)
        : await mutateClinicalRecord({
          clinicId: currentClinicId, collection: 'inventory', id: newItem.itemCode,
          expectedRevision: null, data: newItem, action: 'save',
          ...(csv && { inventoryImportBatchId: csv.batchId, expectedUid: sessionUser?.uid }),
        }, csv ? { maxAttempts: 1 } : undefined);
      console.log('[Inventory] create success', newItem.itemCode);
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. The prior clinic’s save may have completed.');
      // The confirmed prefix owns the list. Only refresh a row already on
      // screen; a newly saved item outside that prefix arrives via the listener.
      setInventory(prev => {
        const current = prev.find(item => item.itemCode === newItem.itemCode);
        if (!current || (current.revision ?? 0) > (saved.revision ?? 0)) return prev;
        return prev.map(item => item.itemCode === newItem.itemCode
          ? { ...item, ...newItem, revision: saved.revision } : item);
      });

      triggerToast(`Product ${newItem.itemName} saved to cloud database.`);
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) throw e;
      console.error('[Inventory] create failed', e);
      triggerToast("Failed to save product to cloud.");
      throw e;
    }
  };

  const updateInventoryItem = async (updatedItem: InventoryItem) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) throw new Error('Workspace is closing. No changes were started.');
    const captured = mutationScope.capture();
    if (!canChangeRecords) throw new Error('Inventory changes require an online clinic session.');
    const invalid = inventoryValidationError(updatedItem);
    if (invalid) throw new Error(invalid);
    if (currentClinicId === 'demo-clinic') {
      setInventory(previous => previous.map(item => item.itemCode === updatedItem.itemCode ? updatedItem : item));
      return;
    }
    try {
      await initializeFirebase();
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. Reload the active clinic.');
    } catch (e) {
      console.error('[Inventory] init failed', e);
      throw new Error('Database initialization failed.');
    }
    if (!dbRef || !firestore) throw new Error('Database is not connected yet.');
    try {
      console.log('[Inventory] updating item', updatedItem.itemCode);
      if (!currentClinicId) {
        triggerToast('No clinic workspace detected. Please login again.');
        throw new Error('No clinic is selected.');
      }

      const saved = await mutateClinicalRecord({
        clinicId: currentClinicId, collection: 'inventory', id: updatedItem.itemCode,
        expectedRevision: updatedItem.revision ?? 0, data: updatedItem, action: 'save'
      });
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. The prior clinic’s save may have completed.');
      setInventory(previous => previous.map(item => item.itemCode === updatedItem.itemCode
        && (item.revision ?? 0) <= (saved.revision ?? 0)
        ? { ...updatedItem, revision: saved.revision } : item));
      console.log('[Inventory] update success', updatedItem.itemCode);
      triggerToast(`Product ${updatedItem.itemName} updated in cloud.`);
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) throw e;
      console.error('[Inventory] update failed', e);
      triggerToast("Failed to update product in cloud.");
      throw e;
    }
  };

  const deleteInventoryItem = async (itemCode: string, reviewedRevision?: number) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) throw new Error('Workspace is closing. No changes were started.');
    const captured = mutationScope.capture();
    if (!canChangeRecords) throw new Error('Inventory changes require an online clinic session.');
    const existing = inventory.find(item => item.itemCode === itemCode);
    if (reviewedRevision !== undefined && (!existing || (existing.revision ?? 0) !== reviewedRevision)) {
      throw new Error('This item changed. Reopen it before confirming deletion.');
    }
    if (existing?.billingStockEntryId) throw new Error('This item is part of billing history and must remain available for stock returns.');
    if (currentClinicId === 'demo-clinic') {
      setInventory(previous => previous.filter(item => item.itemCode !== itemCode));
      return;
    }
    try {
      await initializeFirebase();
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. Reload the active clinic.');
    } catch (e) {
      console.error('[Inventory] init failed', e);
      throw new Error('Database initialization failed.');
    }
    if (!dbRef || !firestore) throw new Error('Database is not connected yet.');
    try {
      console.log('[Inventory] deleting item', itemCode);
      if (!currentClinicId) {
        triggerToast('No clinic workspace detected. Please login again.');
        throw new Error('No clinic is selected.');
      }

      if (!existing) throw new Error('Reload the item before deleting.');
      const saved = await mutateClinicalRecord({
        clinicId: currentClinicId, collection: 'inventory', id: itemCode,
        expectedRevision: reviewedRevision ?? existing.revision ?? 0, action: 'delete'
      });
      if (!mutationScope.isCurrent(captured)) throw new Error('Workspace changed. The prior clinic’s delete may have completed.');
      setInventory(previous => previous.filter(item => item.itemCode !== itemCode
        || (item.revision ?? 0) > (saved.revision ?? 0)));
      console.log('[Inventory] delete success', itemCode);
      triggerToast(`Product removed from cloud database.`);
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) throw e;
      console.error('[Inventory] delete failed', e);
      triggerToast("Failed to delete product.");
      throw e;
    }
  };

  const updatePatientRecord = async (updatedRecord: PatientRecord,
    reportError: (message: string, field?: PatientValidationField) => void = triggerToast) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) return false;
    const captured = mutationScope.capture();
    if (!canChangeRecords) {
      reportError('Clinical changes require an online clinic session.');
      return false;
    }
    const invalid = patientValidationIssue(updatedRecord);
    if (invalid) { reportError(invalid.message, invalid.field); return false; }
    if (currentClinicId === 'demo-clinic') {
      setPatients(prev => prev.map(p => p.id === updatedRecord.id ? {
        ...updatedRecord, balance: p.balance, billing: p.billing, legacyBillingBalance: p.legacyBillingBalance,
        billableItems: p.billableItems, revision: p.revision,
      } : p));
      triggerToast('Clinical record updated in the demo workspace.');
      return true;
    }

    if (!dbRef || !firestore) {
      reportError('Database unavailable. Changes were not saved; please try again.');
      return false;
    }

    try {
      console.log(`[Firebase] Overwriting patient document ${updatedRecord.id} in cloud...`);
      if (!currentClinicId) {
        reportError('No clinic workspace detected. Please login again.');
        return false;
      }

      const recordBytes = firestoreDocBytes(updatedRecord);
      if (recordBytes > MAX_PATIENT_DOC_BYTES) {
        reportError(
          `Patient photos are too large to store (${formatBytes(recordBytes)} of ${formatBytes(MAX_PATIENT_DOC_BYTES)} allowed). Remove a photo and save again.`
        );
        return false;
      }

      const payload = updatedRecord.status === 'Discharged' && !updatedRecord.dischargedAt
        ? { ...updatedRecord, dischargedAt: new Date().toISOString() } : updatedRecord;
      const saved = await mutateClinicalRecord({
        clinicId: currentClinicId, collection: 'patients', id: updatedRecord.id,
        expectedRevision: updatedRecord.revision ?? 0, data: payload, action: 'save', preservePatientBilling: true
      });

      console.log(`[Firebase] Successfully updated patient record ${updatedRecord.id} in cloud.`);
      // Keep the returned version on both the list and the edit buffer.
      if (!mutationScope.isCurrent(captured)) return false;
      setPatients(prev => prev.map(p => p.id === updatedRecord.id && (p.revision ?? 0) < saved.revision
        ? { ...payload, revision: saved.revision, balance: p.balance, billing: p.billing,
          legacyBillingBalance: p.legacyBillingBalance, billableItems: p.billableItems } : p));
      triggerToast(`Clinical record updated successfully.`);
      return true;
    } catch (e) {
      if (!mutationScope.isCurrent(captured)) return false;
      console.error('[Firebase Error] Failed to update patient document:', e);
      reportError(e instanceof Error ? e.message : 'Could not save this record.');
      return false;
    }
  };

  const activeBillingClinic = () => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration) || !canChangeRecords || !currentClinicId
      || (currentClinicId !== 'demo-clinic' && !navigator.onLine)) throw new Error('Open an editable clinic to use billing.');
    return currentClinicId;
  };
  const pendingKey = (clinic: string, patientId: string) => JSON.stringify([sessionUser?.uid ?? 'demo', clinic, patientId]);
  const billingActor = { uid: sessionUser?.uid ?? '', assertWorkspace: activeBillingClinic };
  const applyBillingRecords = (patientId: string, records: BillingRecords) => {
    const patient = patientFromDocument(patientId, records.patient);
    setPatients(rows => rows.map(row => row.id === patientId && (row.revision ?? 0) <= (patient.revision ?? 0) ? patient : row));
    if (!records.inventory.length && !records.missingItemCodes?.length) return;
    setInventory(rows => rows.filter(row => !records.missingItemCodes?.includes(row.itemCode)).map(row => {
      const stock = records.inventory.find(item => item.itemCode === row.itemCode);
      return stock && (row.revision ?? 0) <= (stock.revision ?? 0) ? inventoryFromDocument(row.itemCode, stock) : row;
    }));
  };
  const applyBillingResult = (patientId: string, result: BillingCommit) => {
    setDaybookReviewVersion(v => v + 1);
    if (result.records) {
      applyBillingRecords(patientId, result.records);
      return;
    }
    setPatients(rows => rows.map(row => row.id === patientId && (row.revision ?? 0) <= result.patientRevision ? {
      ...row, legacyBillingBalance: row.legacyBillingBalance === undefined ? row.balance : row.legacyBillingBalance,
      balance: result.state.balanceMinor / 100, billing: result.state, revision: result.patientRevision,
    } : row));
    if (result.stock.length) setInventory(rows => rows.map(row => {
      const stock = result.stock.find(item => item.itemCode === row.itemCode);
      return stock && (row.revision ?? 0) <= stock.revision ? { ...row, ...stock } : row;
    }));
  };
  const billingGateway: BillingGateway = {
    async pending(patientId) {
      const clinicId = activeBillingClinic();
      const local = pendingBilling.current.get(pendingKey(clinicId, patientId));
      return local ?? (clinicId === 'demo-clinic' ? null : await loadUnconfirmedPayment(clinicId, patientId, billingActor));
    },
    async submit(operationId, draft, patientId, expectedPatientRevision, selected) {
      const clinicId = activeBillingClinic();
      const operation = { clinicId, operationId, draft, patientId, expectedPatientRevision };
      const patient = selected?.id === patientId ? selected : patients.find(row => row.id === patientId);
      if (!patient) throw new Error('Reload this patient before saving.');
      if (firestoreDocBytes(patient) > MAX_PATIENT_DOC_BYTES) throw new Error('This patient record is too large to update safely.');
      const key = pendingKey(clinicId, patientId);
      const unresolved = pendingBilling.current.get(key);
      if (unresolved && JSON.stringify(unresolved) !== JSON.stringify(operation)) {
        throw new Error('Resolve the unconfirmed billing save before starting a new one.');
      }
      const trusted = (draft.kind === 'charge' || (draft.kind === 'reversal' && draft.returnStock))
        && await usesTrustedInventory(clinicId, billingActor);
      activeBillingClinic();
      if (clinicId !== 'demo-clinic') pendingBilling.current.set(key, operation);
      let result;
      try {
        result = clinicId === 'demo-clinic'
          ? (demoBilling.current ??= createDemoBilling()).commit(operation, patient, inventory, currentClinicName, sessionUser?.uid ?? 'demo')
          : trusted ? await commitStockBilling(operation, billingActor) : await commitBilling(operation, billingActor);
      } catch (error) {
        if (error instanceof Error && ['ClinicalConflictError', 'UnconfirmedPaymentError', 'StockAvailabilityError'].includes(error.name)
          && pendingBilling.current.get(key) === operation) {
          pendingBilling.current.delete(key);
        }
        throw error;
      }
      activeBillingClinic();
      if (pendingBilling.current.get(key) === operation) pendingBilling.current.delete(key);
      // Acknowledge only now that this result is accepted in the current scope.
      // A failed acknowledgement keeps the marker recoverable; it never turns
      // a confirmed payment into an uncertain save.
      applyBillingResult(patientId, result);
      if (operation.draft.kind === 'payment' && clinicId !== 'demo-clinic') {
        try { await acknowledgeBillingPayment(operation, billingActor); }
        catch { return { ...result, needsPaymentAcknowledgement: true }; }
      }
      return result;
    },
    async history(patientId, after) {
      const clinicId = activeBillingClinic();
      const result = clinicId === 'demo-clinic' ? demoBilling.current?.history(patientId) ?? { entries: [], next: null }
        : await loadBillingHistory({ clinicId, patientId, after, includeStockReturns: lotsEnabled });
      activeBillingClinic();
      return result;
    },
    returnStock: lotsEnabled ? async (patientId, entryId, reason) => {
      await returnBilledStock(activeBillingClinic(), billingActor, patientId, entryId, reason);
    } : undefined,
    async reconcile(patientId) {
      const clinicId = activeBillingClinic();
      if (clinicId === 'demo-clinic') {
        const patient = patients.find(row => row.id === patientId);
        if (!patient) throw new Error('This patient is no longer available.');
        return reconcileBillingLedger(patient.billing ?? null, demoBilling.current?.history(patientId).entries ?? []);
      }
      return checkBillingReconciliation(clinicId, patientId, activeBillingClinic);
    },
    async refreshRecords(patientId, itemCodes) {
      const clinicId = activeBillingClinic();
      if (clinicId === 'demo-clinic') return;
      const records = await loadBillingRecords({ clinicId, patientId, itemCodes });
      activeBillingClinic();
      applyBillingRecords(patientId, records);
    },
    async receipt(patientId, entryId) {
      const clinicId = activeBillingClinic();
      const result = clinicId === 'demo-clinic' ? demoBilling.current?.receipt(patientId, entryId)
        : await loadPaymentReceipt({ clinicId, patientId, entryId });
      activeBillingClinic();
      if (!result) throw new Error('No posted receipt for that patient.');
      return result;
    },
  };

  const toggleConsultationStatus = async (id: string) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) return;
    const captured = mutationScope.capture();
    if (!canChangeRecords || !currentClinicId) {
      triggerToast('Consultation changes require an online clinic session.');
      return;
    }
    const current = consultations.find(record => record.id === id);
    if (!current) return;
    if (current.patientId) {
      triggerToast('Structured treatment records are locked. Record a new visit instead.');
      return;
    }
    const updated: Consultation = { ...current, status: current.status === 'Draft' ? 'Completed' : 'Draft' };
    try {
      if (currentClinicId !== 'demo-clinic') {
        const saved = await mutateClinicalRecord({
          clinicId: currentClinicId, collection: 'consultations', id,
          expectedRevision: current.revision ?? 0, data: { status: updated.status }, action: 'save',
          expectedUid: sessionUser?.uid, consultationStatusOnly: true
        });
        updated.revision = saved.revision;
      }
      if (!mutationScope.isCurrent(captured)) return;
      setConsultations(previous => previous.map(record => record.id === id && record.revision === current.revision
        ? { ...record, status: updated.status, revision: updated.revision }
        : record));
      triggerToast('Consultation status saved.');
    } catch (error) {
      if (!mutationScope.isCurrent(captured)) return;
      triggerToast(error instanceof Error ? error.message : 'Consultation was not changed.');
    }
  };

  const publishConsultation = (record: Consultation) => {
    setConsultations(rows => {
      const found = rows.find(row => row.id === record.id);
      if (!found) return [record, ...rows].sort(compareConsultationHistory);
      return (found.revision ?? 0) >= (record.revision ?? 0) ? rows : rows.map(row => row.id === record.id ? record : row);
    });
  };
  const saveConsultationRecord = async (patient: PatientRecord, draft: ConsultationDraft): Promise<boolean> => {
    const clinicId = activeBillingClinic();
    if (clinicId === 'demo-clinic') {
      const invalid = consultationValidationError(draft, inventory);
      if (invalid) throw new Error(invalid);
      const record = { ...buildConsultationRecord(draft.operationId ?? crypto.randomUUID(), draft, patient), revision: 1 };
      const quote = quoteVisitBilling(draft.treatments);
      const changes = treatmentStockChanges(draft.treatments, inventory);
      const raw = patient.legacyBillingBalance === undefined ? patient.balance : patient.legacyBillingBalance;
      if (quote) {
        const post = !draft.deferBilling && canAutoPostVisitCharge(patient.billing, raw, Date.parse(draft.occurredAt), quote.amountMinor, changes.length);
        record.visitBilling = { ...quote, status: post ? 'posted' : 'pending' };
        if (post) applyBillingResult(patient.id, (demoBilling.current ??= createDemoBilling()).postVisit(record.id, quote, patient, draft.staffUid));
      }
      publishConsultation(record);
      setInventory(previous => previous.map(item => changes.find(change => change.itemCode === item.itemCode) ?? item));
    } else {
      const result = draft.treatments.length > 0 && await usesTrustedInventory(clinicId, billingActor)
        ? await saveStockVisit(clinicId, billingActor, draft)
        : await saveConsultation({ clinicId, draft, ...billingActor });
      if (!mutationScope.isCurrent(workspaceGeneration)) return false;
      publishConsultation(result.consultation);
      if (result.patient) applyBillingRecords(patient.id, { patient: result.patient, inventory: [] });
      if (result.inventory.length) setInventory(previous => previous.map(item => {
        const change = result.inventory.find(row => row.itemCode === item.itemCode);
        return change && (change.revision ?? 0) >= (item.revision ?? 0) ? change : item;
      }));
    }
    setTreatmentLink(null);
    return true;
  };
  const changeConsultationRecord = async (patient: PatientRecord, visit: Consultation, change: ConsultationChange): Promise<boolean> => {
    const clinicId = activeBillingClinic();
    if (clinicId === 'demo-clinic') {
      const current = consultations.find(row => row.id === visit.id && row.patientId === patient.id);
      if (!current || current.revision !== visit.revision) throw new Error('This visit changed. Reopen it before saving.');
      const invalid = consultationChangeError(current, change);
      if (invalid) throw new Error(invalid);
      const updated = { ...current, revision: (current.revision ?? 0) + 1 };
      if (change.kind === 'correct') {
        Object.assign(updated, { type: change.type, notes: change.notes.trim(),
          modifiedAt: new Date().toISOString(), correctionReason: change.reason.trim() });
      } else if (current.visitBilling?.status === 'pending') {
        if (change.kind === 'waive-charge') updated.visitBilling = { ...current.visitBilling, status: 'waived', reason: change.reason.trim() };
        else {
          if ((patient.revision ?? 0) !== change.expectedPatientRevision) throw new Error('The balance changed. Review it again.');
          applyBillingResult(patient.id, (demoBilling.current ??= createDemoBilling()).postVisit(visit.id, current.visitBilling, patient, sessionUser?.uid ?? 'demo'));
          updated.visitBilling = { ...current.visitBilling, status: 'posted' };
        }
      }
      publishConsultation(updated);
    } else {
      const result = await changeConsultation({ clinicId, patientId: patient.id, id: visit.id, expectedRevision: visit.revision ?? 0, change, ...billingActor });
      if (!mutationScope.isCurrent(workspaceGeneration)) return false;
      publishConsultation(result.consultation);
      if (result.patient) applyBillingRecords(patient.id, { patient: result.patient, inventory: [] });
    }
    return true;
  };

  const loadAppointmentPatient = async (id: string, stillOpen: () => boolean = () => true, freshRecord = false) => {
    if (leaving.current || !mutationScope.isCurrent(workspaceGeneration) || !currentClinicId || !stillOpen()) return null;
    let patient = freshRecord ? undefined : patients.find(record => record.id === id);
    if (!patient && currentClinicId !== 'demo-clinic') {
      const { db, firestore: fs } = await initializeFirebase();
      if (!mutationScope.isCurrent(workspaceGeneration) || !stillOpen()) return null;
      const reference = fs.doc(db, 'clinics', currentClinicId, 'patients', id);
      const snapshot = await (freshRecord ? fs.getDocFromServer(reference)
        : online ? fs.getDoc(reference) : fs.getDocFromCache(reference));
      if (!mutationScope.isCurrent(workspaceGeneration) || !stillOpen()) return null;
      if (!snapshot.exists()) throw new Error('The linked patient is no longer available in this clinic.');
      patient = patientFromDocument(snapshot.id, snapshot.data());
    }
    if (!patient) throw new Error('The linked demo patient is no longer available.');
    return patient;
  };

  const openAppointmentPatient = async (id: string, stillOpen: () => boolean = () => true, freshRecord = false) => {
    const patient = await loadAppointmentPatient(id, stillOpen, freshRecord);
    if (!patient) return;
    setTreatmentLink(null);
    setShortcut(null); setPatientToOpen(patient); setPatientDossierView(null); setSearchQuery(''); setActiveTab('patients');
  };

  const openPatientBilling = async (id: string, stillOpen: () => boolean = () => true) => {
    const patient = await loadAppointmentPatient(id, stillOpen);
    if (!patient) return;
    setTreatmentLink(null);
    setShortcut(null); setPatientToOpen(patient); setPatientDossierView('Billing'); setSearchQuery(''); setActiveTab('patients');
  };

  const openAppointmentTreatment = async (
    appointment: { id: string; patientId: string; occurredAt: string | null; dueAt: string },
    stillOpen: () => boolean = () => true
  ) => {
    if (!canChangeRecords) throw new Error('An online clinic session is required to record treatments.');
    const patient = await loadAppointmentPatient(appointment.patientId, stillOpen);
    if (!patient) return;
    setTreatmentLink({
      patientId: patient.id,
      appointmentId: appointment.id,
      occurredAt: appointment.occurredAt || appointment.dueAt
    });
    setShortcut(null); setPatientToOpen(patient); setPatientDossierView(null); setSearchQuery(''); setActiveTab('patients');
  };

  const navigateTo = (tab: string) => {
    if (!schedulingUiEnabled && (tab === 'appointments' || tab === 'follow-ups')) return false;
    if (tab !== activeTab) {
      if (!confirmDiscardUnsavedDrafts()) return false;
      setSearchQuery('');
      setPatientToOpen(null);
      setPatientDossierView(null);
    }
    setShortcut(null);
    setTreatmentLink(null);
    setActiveTab(tab);
    return true;
  };

  const openShortcut = (tab: string, action: WorkspaceShortcut) => {
    if (!navigateTo(tab)) return;
    setShortcut({ scope: workspaceKey, action });
  };

  const assistantSchedule = useMemo<AssistantSchedule>(() => ({
    window: appointments.window,
    availability: (currentClinicId !== 'demo-clinic' && !online) || appointments.fromCache ? 'offline' :
      appointments.busy ? 'loading' : appointments.error ? 'error' : appointments.loaded ? 'ready' : 'loading',
    partial: appointments.hasMore,
    rows: assistantAllowed ? appointments.rows.filter(row => row.status === 'scheduled')
      .map(({ id, revision, patientName, dueAt, type }) => ({ id, revision, patientName, dueAt, type })) : [],
  }), [appointments.window, appointments.fromCache, appointments.busy, appointments.error, appointments.loaded,
    appointments.hasMore, appointments.rows, assistantAllowed, currentClinicId, online]);

  useLayoutEffect(() => {
    assistantCurrent.current = assistantCanEdit ? { scopeKey: assistantScopeKey, schedule: assistantSchedule } : null;
    return () => { assistantCurrent.current = null; };
  }, [assistantCanEdit, assistantScopeKey, assistantSchedule]);

  const currentReviewProblem = (proposal: AssistantReschedule, stillOpen: () => boolean): string | null => {
    const current = assistantCurrent.current;
    if (!stillOpen() || leaving.current || !currentClinicId || !assistantUid ||
        !mutationScope.isCurrent(workspaceGeneration) || current?.scopeKey !== assistantScopeKey ||
        (!isDemoWorkspace && assistantAccessRef.current !== verifiedAccess)) {
      return 'This workspace cannot review the change. No appointment was edited.';
    }
    if (current.schedule.availability !== 'ready' || !matchAssistantReschedule(proposal, current.schedule.rows)) {
      return 'The appointment or schedule changed. Ask again before reviewing.';
    }
    return null;
  };

  const verifyAssistantReview = async (proposal: AssistantReschedule, stillOpen: () => boolean) => {
    const problem = currentReviewProblem(proposal, stillOpen);
    if (problem) return problem;
    if (!isDemoWorkspace && currentClinicId && assistantUid) {
      const role = await readAssistantRole(currentClinicId, assistantUid);
      if (!role || role !== verifiedAccess?.role) {
        return 'Your clinic access changed or could not be verified. Reopen the assistant before continuing.';
      }
    }
    return currentReviewProblem(proposal, stillOpen);
  };

  const reviewAssistantReschedule = async (proposal: AssistantReschedule, stillOpen: () => boolean): Promise<string | null> => {
    const problem = await verifyAssistantReview(proposal, stillOpen) ?? currentReviewProblem(proposal, stillOpen);
    if (problem) return problem;
    if (!assistantEditorTime(proposal.proposedDueAt)) {
      return 'This device cannot represent the proposed time in the appointment editor. Choose a different time.';
    }
    setAssistantHandoff({ scopeKey: assistantScopeKey, proposal });
    navigateTo('appointments');
    return null;
  };

  const mayInvestigate = () => !!currentClinicId && !!assistantUid && online && !isDemoWorkspace && assistantAllowed &&
    !leaving.current && mutationScope.isCurrent(workspaceGeneration) && assistantAccessRef.current === verifiedAccess;

  const lookupAssistantTool = async (call: AssistantToolCall, signal: AbortSignal): Promise<AssistantLookup> => {
    if (!assistantWorker || !currentClinicId || !mayInvestigate() || signal.aborted) return { error: 'access-denied' };
    const { auth } = await initializeFirebase();
    const user = auth.currentUser;
    if (!mayInvestigate() || signal.aborted || !user || user.uid !== assistantUid) return { error: 'access-denied' };
    const token = await user.getIdToken();
    if (!mayInvestigate() || signal.aborted || auth.currentUser?.uid !== assistantUid) return { error: 'access-denied' };
    const reply = await requestAssistantTool(assistantWorker, currentClinicId, token, call, signal);
    return mayInvestigate() && !signal.aborted && auth.currentUser?.uid === assistantUid ? reply : { error: 'access-denied' };
  };

  const countAssistantInventory = async (signal: AbortSignal): Promise<number | null> => {
    if (signal.aborted || !assistantAllowed || leaving.current || !mutationScope.isCurrent(workspaceGeneration)) return null;
    if (isDemoWorkspace) return inventory.length;
    if (!currentClinicId || !assistantUid || !mayInvestigate()) return null;
    const { auth } = await initializeFirebase();
    const current = () => !signal.aborted && navigator.onLine && mayInvestigate() && auth.currentUser?.uid === assistantUid;
    if (!current() || await readAssistantRole(currentClinicId, assistantUid) !== verifiedAccess?.role || !current()) return null;
    const count = await loadInventoryCatalogCount(currentClinicId);
    return current() && await readAssistantRole(currentClinicId, assistantUid) === verifiedAccess?.role && current() ? count : null;
  };

  const chatWithClinicQuery = async (
    prompt: string, history: readonly ClinicPlanTurn[], signal: AbortSignal,
  ): Promise<ClinicQueryReply> => {
    const unavailable = () => new Error('Clinic queries are unavailable. Reopen the assistant in the signed-in localhost sample workspace.');
    const configKey = workspaceAIConfigIdentity();
    if (!workspaceAIPreviewAvailable() || !currentClinicId || !assistantUid || signal.aborted || !mayInvestigate()) throw unavailable();
    const { app, auth } = await initializeFirebase();
    const current = () => !signal.aborted && navigator.onLine && mayInvestigate() &&
      auth.currentUser?.uid === assistantUid && app.options.projectId === 'vetcloudpro-staging-6f819b';
    const verifyAccess = async () => {
      if (!current() || await readAssistantRole(currentClinicId, assistantUid) !== verifiedAccess?.role || !current()) {
        throw unavailable();
      }
    };
    await verifyAccess();
    const configIsCurrent = () => workspaceAIConfigIdentity() === configKey;
    const setupChanged = () => new Error('AI setup changed. Ask again to use the saved configuration.');
    if (!configIsCurrent()) throw setupChanged();

    // The provider returns plans only, never clinic evidence.
    // The component's empty history also marks the first send after Clear chat.
    const historyKey = `${assistantScopeKey}:${configKey}`;
    if (!history.length || clinicQueryHistory.current.key !== historyKey) {
      clinicQueryHistory.current = { key: historyKey, turns: [] };
    }
    const context = clinicQueryHistory.current;
    const action = await planWorkspaceClinicQuery(prompt, context.turns, signal);
    await verifyAccess();
    if (!configIsCurrent()) throw setupChanged();
    if (action.kind === 'conversation') {
      context.turns = [...context.turns, { prompt, plan: null }].slice(-workspaceAIHistoryLimit);
      return { kind: 'decline', message: `General AI reply (no clinic records checked or changed): ${action.message}`, plan: null };
    }
    if (action.kind === 'decline') return { kind: 'decline',
      message: 'I couldn’t verify an answer from clinic records for that question. Try naming the record, list, or field you want me to check.', plan: null };

    const plans = 'plans' in action ? action.plans : [action.plan];
    const notice = 'notice' in action ? action.notice : undefined;
    const outcomes = await executeClinicQueries(plans, table => readClinicQuerySource(
      { clinicId: currentClinicId, uid: assistantUid, role: verifiedAccess?.role ?? null },
      table, signal, () => current() && configIsCurrent(),
    ));
    await verifyAccess();
    if (!configIsCurrent()) throw setupChanged();
    // The verified answer with patient names or amounts is rendered locally and
    // never leaves this device; only plans with verified sources are retained.
    const verified = plans.filter((_, index) => outcomes[index].status === 'ok' || outcomes[index].status === 'partial');
    if (verified.length && !notice && clinicQueryHistory.current === context) {
      const turn = verified.length === 1 ? { prompt, plan: verified[0] } : { prompt, plans: verified };
      context.turns = [...context.turns, turn].slice(-workspaceAIHistoryLimit);
    }
    if (plans.length === 1) return { kind: 'result', outcome: outcomes[0], plan: plans[0], ...(notice ? { notice } : {}) };
    return { kind: 'results', results: plans.map((plan, index) => ({ plan, outcome: outcomes[index] })) };
  };

  // Local, read-only front-desk briefing. It reads the signed-in clinic's real
  // staging records, makes no provider call and forwards nothing. The same
  // localhost/staging and access gates as the other preview callbacks apply.
  const briefingForClinic = async (signal: AbortSignal): Promise<DailyBriefingOutcome> => {
    const unavailable = (): DailyBriefingOutcome => ({ kind: 'unavailable',
      message: 'Today’s briefing is unavailable. Reopen the assistant in the signed-in localhost staging workspace.' });
    if (!workspaceAIPreviewAvailable() || !currentClinicId || !assistantUid || signal.aborted || !mayInvestigate()) return unavailable();
    const { app, auth } = await initializeFirebase();
    const current = () => !signal.aborted && navigator.onLine && mayInvestigate() &&
      auth.currentUser?.uid === assistantUid && app.options.projectId === 'vetcloudpro-staging-6f819b';
    if (!current()) return unavailable();
    const outcome = await loadDailyBriefing({
      clinicId: currentClinicId, uid: assistantUid, role: verifiedAccess?.role ?? null,
      signal, isCurrent: current,
    });
    return current() ? outcome : unavailable();
  };

  const openAssistantPerson = async (id: string, stillOpen: () => boolean): Promise<string | null> => {
    const problem = 'Clinic access changed or could not be verified. Ask again before opening a record.';
    const current = () => stillOpen() && mayInvestigate();
    if (!currentClinicId || !assistantUid || !assistantResourceId.test(id) || !current()) return problem;
    const role = await readAssistantRole(currentClinicId, assistantUid);
    if (!current() || !role || role !== verifiedAccess?.role) return problem;
    // After a staff click, this is the existing patient-view handoff, not a
    // data source for the assistant. Refresh rather than opening a cached row.
    await openAppointmentPatient(id, current, true);
    return current() ? null : problem;
  };

  const saveAppointmentFromEditor = async (
    id: string, revision: number | null, draft: Parameters<typeof appointments.save>[2],
    proposal?: AssistantReschedule, stillOpen = () => true,
  ) => {
    if (proposal) {
      const problem = await verifyAssistantReview(proposal, stillOpen) ?? currentReviewProblem(proposal, stillOpen);
      if (problem) throw new Error(problem);
    }
    return appointments.save(id, revision, draft);
  };

  const handleFollowUpContact = async (row: Appointment, contacted: boolean) => {
    if (!currentClinicId || !followUpUid || !canChangeRecords || !followUpIsCurrent()) throw new Error('Choose an online editable clinic.');
    if (currentClinicId === 'demo-clinic') return appointments.recordDemoFollowUpContact(row, contacted);
    const updated = await recordFollowUpContact({ clinicId: currentClinicId, uid: followUpUid, row, contacted });
    if (!followUpIsCurrent()) throw new Error('The clinic workspace changed.');
    appointments.applyFollowUpContact(updated);
    return updated;
  };

  // --- RENDER CONTENT DEPENDING ON NAVIGATION TABS ---
  const renderContent = () => {
    const visibleTab = !schedulingUiEnabled && (activeTab === 'appointments' || activeTab === 'follow-ups')
      ? 'dashboard' : activeTab;
    switch (visibleTab === 'end-of-day-close' && !canOpenClose ? 'dashboard' : visibleTab) {
      case 'end-of-day-close':
        return currentClinicId && sessionUser && <WorkspaceEndOfDayClose
          key={JSON.stringify([currentClinicId, sessionUser.uid])}
          clinicId={currentClinicId} uid={sessionUser.uid} workspaceGeneration={workspaceGeneration}
          isCurrent={mutationScope.isCurrent} enabled={canOpenClose} online={online || currentClinicId === 'demo-clinic'}
          load={currentClinicId === 'demo-clinic' ? loadDemoClosePage : loadEndOfDayPage}
          showAppointments={schedulingUiEnabled}
          clerkPreview={currentClinicId === 'demo-clinic' && sessionUser.isDemo && aiEnabled
            ? <AIClerkDemo key={workspaceGeneration} /> : undefined}
          onOpenPatient={openAppointmentPatient} onReviewBilling={openPatientBilling} onBack={() => navigateTo('dashboard')}
        />;
      case 'follow-ups':
        return canReadClinic ? <FollowUpQueue
          key={JSON.stringify([currentClinicId, followUpUid, currentClinicRole, online, workspaceGeneration])}
          canEdit={canChangeRecords} online={online || currentClinicId === 'demo-clinic'} isCurrent={followUpIsCurrent}
           load={loadFollowUps} subscribe={currentClinicId === 'demo-clinic' ? undefined : watchFollowUps}
           onContact={handleFollowUpContact} onOpenPatient={openAppointmentPatient} onBack={() => navigateTo('dashboard')}
        /> : null;
      case 'dashboard':
      default: {
        const liveReview = daybookReview.scope === workspaceKey ? daybookReview : null;
        return (
          <DashboardHome
            patients={patients}
            inventory={inventory.filter(item => !item.inventoryRetired)}
            consultations={consultations}
            chronologicalConsultations={clinicPages.state.consultations.chronological}
            appointments={appointments.rows}
            onToggleStatus={toggleConsultationStatus}
            partialData={currentClinicId !== 'demo-clinic'}
            visitPage={isDemoWorkspace ? undefined : clinicPages.state.consultations}
            stockPage={isDemoWorkspace ? undefined : clinicPages.state.inventory}
            offline={!online && !isDemoWorkspace}
            clinicName={currentClinicName}
            canEdit={canChangeRecords}
            canOpenClose={canOpenClose}
            canOpenFollowUps={schedulingUiEnabled && canReadClinic}
            canOpenStockAlerts={canReadClinic}
            lotTracking={lotsEnabled}
            expiryLots={lotsEnabled && dashboardLots?.key === expiryCandidateKey ? dashboardLots.lots : undefined}
            patientReviewItems={liveReview?.items ?? []}
            patientReviewBusy={isDemoWorkspace ? false : (liveReview?.busy ?? false)}
            patientReviewError={isDemoWorkspace ? '' : (!online && !liveReview?.items.length
              ? 'Offline · today’s patient activity requires a connection.'
              : (liveReview?.error ?? ''))}
            patientReviewPartial={isDemoWorkspace ? false : (liveReview?.partial ?? false)}
            onNavigate={navigateTo}
            onOpenPatient={openAppointmentPatient}
            onOpenAppointments={() => navigateTo('appointments')}
            onBookAppointment={() => openShortcut('appointments', { kind: 'booking' })}
            onOpenStockAlerts={() => openShortcut('inventory', { kind: 'stock-alerts' })}
            onViewStock={itemCode => openShortcut('inventory', { kind: 'stock-item', itemCode })}
            onRefreshAppointments={() => void appointments.load(true)}
            appointmentsBusy={appointments.busy}
            appointmentsError={appointments.error}
            appointmentsPartial={appointments.hasMore}
            appointmentsFromCache={appointments.fromCache}
            appointmentsRange={`${appointments.window.from} through ${appointments.window.through}`}
          />
        );
      }
      case 'appointments':
        return currentClinicId ? <AppointmentsView
          key={JSON.stringify([currentClinicId, sessionUser?.uid, workspaceGeneration])}
          {...appointments} patients={patients} canEdit={canChangeRecords}
          isDemo={sessionUser?.isDemo === true} online={online} clinicId={currentClinicId}
          searchQuery={searchQuery} onWindow={appointments.changeWindow} onLoad={appointments.load}
          onSave={saveAppointmentFromEditor} onOpenPatient={openAppointmentPatient}
          onRecordTreatment={openAppointmentTreatment}
          startBooking={activeShortcut?.kind === 'booking'}
          assistantEnabled={assistantCanEdit}
          assistantReview={assistantReview}
        /> : null;
      case 'patients':
        return (
          <><PatientRecordsView 
            key={JSON.stringify([workspaceKey, patientToOpen?.id, patientDossierView, patientJumpSeq])}
            initialPatientId={patientToOpen?.id}
            initialPatient={patientToOpen ?? undefined}
            initialDossierView={patientDossierView ?? undefined}
            initialTreatmentLink={treatmentLink}
            visitPicker={canChangeRecords && activeShortcut?.kind === 'record-visit' ? activeShortcut : undefined}
            onFinishVisitPicker={() => setShortcut(null)}
            onListReplaced={setListReplaced}
            patients={patients} 
            consultations={consultations}
            demoBookings={appointments.demoRecords()}
            showAppointments={schedulingUiEnabled}
            online={online}
            toastMessage={successToast}
            inventory={inventory.filter(item => !item.inventoryRetired)}
            clinicId={currentClinicId}
            clinicName={currentClinicName}
            clinicLetterhead={clinicLetterhead}
            userProfile={userProfile}
            userSignature={userSignature}
            aiEnabled={aiEnabled}
            searchQuery={searchQuery}
            onCreatePatient={createQuickPatient}
            onUpdatePatient={updatePatientRecord}
            billingGateway={billingGateway}
            onSaveConsultation={saveConsultationRecord}
            onChangeConsultation={changeConsultationRecord}
            onReturnVisitStock={lotsEnabled ? async (patient, visit) => {
              const result = await returnVisitStock(activeBillingClinic(), billingActor, patient.id, visit);
              if (!mutationScope.isCurrent(workspaceGeneration)) return false;
              publishConsultation(result);
              return true;
            } : undefined}
            onToggleStatus={toggleConsultationStatus}
            triggerToast={notifyCurrentWorkspace}
            patientSearch={currentClinicId && canReadClinic ? {
              scopeKey: clinicScanKey, online: clinicScanOnline, isCurrent: clinicScanIsCurrent,
              load: async after => currentClinicId === 'demo-clinic'
                ? loadDemoClinicScanPage(patients, patient => patient.id, after)
                : loadClinicScanPage(currentClinicId, 'patients', after),
              loadPatient: async (id, stillOpen, forVisit) => {
                const patient = await loadAppointmentPatient(id, stillOpen, forVisit && !isDemoWorkspace);
                if (patient && stillOpen()) setTreatmentLink(null);
                return patient;
              },
            } : undefined}
            paging={currentClinicId === 'demo-clinic' ? undefined : {
              active: clinicPages.state.activePatients,
              discharged: clinicPages.state.dischargedPatients,
              load: kind => void clinicPages.load(kind === 'Active' ? 'activePatients' : 'dischargedPatients')
            }}
            consultationPageStatus={currentClinicId === 'demo-clinic' ? undefined : clinicPages.state.consultations}
            catalogPageStatus={currentClinicId === 'demo-clinic' ? undefined : clinicPages.state.inventory}
            onLoadCatalog={() => void clinicPages.load('inventory')}
            canEdit={canChangeRecords}
            veterinarians={clinicVets}
            staffUid={sessionUser?.uid ?? 'demo-user'}
            staffName={sessionUser?.displayName || 'Clinic staff'}
          />
          <ConsultationHistory rows={consultations}
            status={currentClinicId === 'demo-clinic' ? undefined : clinicPages.state.consultations}
            onLoad={() => void clinicPages.load('consultations')}
            canEdit={canChangeRecords} onToggleStatus={toggleConsultationStatus} /></>
        );
      case 'inventory':
        if (clinicPages.state.inventory?.accessDenied) {
          return <p role="alert" className="rounded-xl border border-danger-stroke bg-danger-wash p-3 text-sm text-danger-text-deep">
            {clinicPages.state.inventory.error}
          </p>;
        }
        return (
            <><InventoryControlView
            key={activeShortcut?.kind === 'stock-item' ? JSON.stringify([workspaceKey, activeShortcut.itemCode, activeShortcut.seq ?? 0]) : workspaceKey}
            inventory={inventory} 
            clinicName={currentClinicName}
            clinicLetterhead={clinicLetterhead}
            onAddInventoryItem={createInventoryItem}
            onUpdateInventoryItem={updateInventoryItem}
            onDeleteInventoryItem={deleteInventoryItem}
            searchQuery={searchQuery}
            triggerToast={notifyCurrentWorkspace}
            onListReplaced={setListReplaced}
            initialItemCode={activeShortcut?.kind === 'stock-item' ? activeShortcut.itemCode : undefined}
            stockAlerts={currentClinicId && canReadClinic ? <StockAlerts
              key={clinicScanKey} online={clinicScanOnline} isCurrent={clinicScanIsCurrent}
              trackLegacy={lotsEnabled}
              openOnEntry={activeShortcut?.kind === 'stock-alerts'}
              loadLots={currentClinicId === 'demo-clinic' ? undefined : itemCode => readInventoryLots(currentClinicId, itemCode, {
                uid: sessionUser?.uid ?? '', assertWorkspace() {
                  if (!clinicScanIsCurrent()) throw new Error('Inventory access changed.');
                },
              }, true)}
              load={async after => currentClinicId === 'demo-clinic'
                ? loadDemoClinicScanPage(inventory, item => item.itemCode, after)
                : loadClinicScanPage(currentClinicId, 'inventory', after)}
            /> : undefined}
            partialData={currentClinicId !== 'demo-clinic'}
            showBatchPreview={isDemoWorkspace}
            liveLots={lotsEnabled && currentClinicId && sessionUser ? {
              clinicId: currentClinicId, uid: sessionUser.uid, canEdit: canChangeRecords,
              onCommitted: item => {
                if (!mutationScope.isCurrent(workspaceGeneration)) return;
                setInventory(rows => rows.map(row => row.itemCode === item.itemCode && (row.revision ?? 0) <= item.revision
                  ? inventoryFromDocument(row.itemCode, item) : row));
              },
            } : undefined}
            offline={!online}
            canEdit={canChangeRecords}
          />
          {currentClinicId !== 'demo-clinic' && <PageControls label="inventory"
            status={clinicPages.state.inventory} onLoad={() => void clinicPages.load('inventory')} />}</>
        );
      case 'laboratory':
        return aiEnabled ? <AILaboratoryView triggerToast={notifyCurrentWorkspace} /> : null;
      case 'settings':
        // Offline device privacy and image storage safeguards are hidden from
        // ordinary clinic users. Their components and saved settings remain intact.
        return (
          <SystemSettingsView
            key={JSON.stringify([currentClinicId, sessionUser?.uid, workspaceGeneration])}
            clinicId={currentClinicId}
            clinicName={currentClinicName}
            role={currentClinicRole}
            onRenameClinic={handleRenameClinic}
            inventory={inventory}
            onAddInventoryItem={createInventoryItem}
            importStatus={canReadClinic && inventoryImport?.scope === workspaceKey ? inventoryImport : undefined}
            beginImport={beginInventoryImport}
            canImport={canChangeRecords}
            aiEnabled={aiEnabled}
            canManageAI={aiAvailable && canChangeRecords}
            showAISettings={aiAvailable}
            isDemo={sessionUser?.isDemo ?? false}
            onSetAIEnabled={async enabled => {
              if (currentClinicId === 'demo-clinic') setDemoAIEnabled(enabled);
              else if (currentClinicId) await setClinicAIEnabled(currentClinicId, enabled);
              else throw new Error('No clinic is selected.');
            }}
            clinicLetterhead={clinicLetterhead}
            onSaveClinicLetterhead={async next => {
              if (currentClinicId === 'demo-clinic') {
                setDemoLetterhead(next);
              } else if (currentClinicId) {
                const saved = await setClinicLetterhead(currentClinicId, next);
                setLoadedLetterhead({ clinicId: currentClinicId, letterhead: saved });
              } else {
                throw new Error('No clinic is selected.');
              }
            }}
            triggerToast={notifyCurrentWorkspace}
          />
        );
      case 'account':
        return (
          <>
            {!online && currentClinicId !== 'demo-clinic'
              ? <p>Account management requires a connection. No changes are queued offline.</p>
              : <AccountSettingsView
                  key={`${currentClinicId}:${sessionUser?.uid}`}
                  role={currentClinicRole}
                  email={sessionUser?.email ?? ''}
                  displayName={userProfile.displayName || sessionUser?.displayName || ''}
                  isDemo={sessionUser?.isDemo ?? false}
                  userProfile={userProfile}
                  savedSignature={userSignature}
                  onSaveProfile={async patch => {
                    if (sessionUser?.isDemo) {
                      setDemoUserProfile(prev => ({ ...prev, ...patch }));
                      if (patch.displayName !== undefined) {
                        setSessionUser(prev => prev ? { ...prev, displayName: patch.displayName || prev.displayName } : prev);
                      }
                    } else if (sessionUser?.uid) {
                      const uid = sessionUser.uid;
                      const saved = await saveUserAccountProfile(uid, patch, loadedUserProfile?.uid === uid ? loadedUserProfile.profile : {});
                      setLoadedUserProfile({ uid, profile: saved });
                      if (saved.displayName) {
                        setSessionUser(prev => prev ? { ...prev, displayName: saved.displayName || prev.displayName } : prev);
                      }
                    } else {
                      throw new Error('Sign in before saving your profile.');
                    }
                  }}
                  onSaveSignature={async dataUrl => {
                    if (sessionUser?.isDemo) {
                      setDemoUserProfile(prev => ({ ...prev, signatureDataUrl: dataUrl }));
                    } else if (sessionUser?.uid) {
                      const uid = sessionUser.uid;
                      const saved = await saveUserSignature(uid, dataUrl, loadedUserProfile?.uid === uid ? loadedUserProfile.profile : {});
                      setLoadedUserProfile({ uid, profile: saved });
                    } else {
                      throw new Error('Sign in before saving your e-signature.');
                    }
                  }}
                  onRemoveSignature={async () => {
                    if (sessionUser?.isDemo) {
                      setDemoUserProfile(prev => ({ ...prev, signatureDataUrl: null }));
                    } else if (sessionUser?.uid) {
                      const uid = sessionUser.uid;
                      const saved = await deleteUserSignature(uid, loadedUserProfile?.uid === uid ? loadedUserProfile.profile : {});
                      setLoadedUserProfile({ uid, profile: saved });
                    } else {
                      throw new Error('Sign in before removing your e-signature.');
                    }
                  }}
                  triggerToast={notifyCurrentWorkspace}
                />}
            <div className="mt-6">
              <OfflineDeviceSettings beforeClear={endSession} />
            </div>
          </>
        );
      case 'staff':
        if (!online && currentClinicId !== 'demo-clinic') return <p>Staff and payroll management require a connection. No changes are queued offline.</p>;
        return (
          <StaffPayrollView
            key={JSON.stringify([currentClinicId, sessionUser?.uid, workspaceGeneration])}
            clinicId={currentClinicId}
            clinicName={currentClinicName}
            user={sessionUser}
            role={currentClinicRole}
            isDemo={sessionUser?.isDemo ?? false}
            isCurrent={followUpIsCurrent}
            triggerToast={notifyCurrentWorkspace}
          />
        );
      case 'team':
        if (!online) return <p>Team and invitation management require a connection.</p>;
        return sessionUser && currentClinicId && currentClinicRole ? (
          <ClinicTeamView
            key={`${currentClinicId}:${sessionUser.uid}`}
            clinicId={currentClinicId}
            clinicName={currentClinicName}
            user={sessionUser}
            role={currentClinicRole}
            triggerToast={notifyCurrentWorkspace}
          />
        ) : null;
      case 'audit':
        return currentClinicId && currentClinicId !== 'demo-clinic' && currentClinicRole
          ? <AuditLogView key={currentClinicId} clinicId={currentClinicId} searchQuery={searchQuery} />
          : <p>Audit events are available to members of a connected clinic.</p>;
    }
  };
    // Unguarded session teardown. Forced sign-out, membership revocation and
    // security-driven invalidation must always win over an open draft.
    const endSession = async () => {
      if (leaving.current) return;
      leaving.current = true;
      setLoggingOut(true);
      mutationScope.invalidate();
      const clinicId = currentClinicId;
      pendingBilling.current.clear();

      setIsAuthenticated(false);
      setCurrentUser(null);
      setSessionUser(null);
      setCurrentClinicId(null);
      setCurrentClinicName('');
      setCurrentClinicRole(null);
      setActiveTab('dashboard');
      setSidebarOpen(false);
      setShortcut(null);
      setPatientToOpen(null);
      setTreatmentLink(null);
      setSearchQuery('');
      setInviteClinicId('');
      setInviteId('');
      setDemoAddedPatients([]);
      setDaybookReview({ scope: '', items: [], busy: false, error: '', partial: false });

      // Keep the seeded demo workspace so logging back in during a presentation
      // doesn't show an empty dashboard. Real clinics refetch on login anyway.
      const demo = demoBilling.current;
      demoBilling.current = null;
      if (clinicId === 'demo-clinic' && demo) {
        setPatients(rows => rows.map(row => {
          const original = demo.startingBalances.get(row.id);
          return original ? { ...row, ...original, billing: undefined } : row;
        }));
        setInventory(rows => rows.map(row => {
          const change = demo.stockDeltas.get(row.itemCode);
          return change === undefined ? row : { ...row, stock: Math.max(0, row.stock - change), billingStockEntryId: undefined };
        }));
        setConsultations(rows => rows.map(row => row.visitBilling?.status === 'posted'
          ? { ...row, visitBilling: { ...row.visitBilling, status: 'pending' } }
          : row));
      } else if (clinicId !== 'demo-clinic') {
        setPatients([]);
        setInventory([]);
        setConsultations([]);
      }

      triggerToast("Securely logged out of the system.");
      try {
        if (sessionUser && !sessionUser.isDemo) {
          const { auth } = await initializeFirebase();
          const { signOut } = await import('firebase/auth');
          await signOut(auth);
        }
      } catch (error) {
        console.error('[Auth] Sign-out failed:', error);
      } finally {
        leaving.current = false;
        setLoggingOut(false);
      }
    };

    // A user-initiated logout reuses the in-app navigation guard so one click
    // cannot silently discard unsaved work.
    const handleLogout = async () => {
      if (!confirmDiscardUnsavedDrafts()) return;
      await endSession();
    };

    const handleSelectClinic = async (membership: ClinicMembership) => {
      if (leaving.current || !sessionUser || !mutationScope.isCurrent(workspaceGeneration)) return;
      const captured = mutationScope.capture();
      const { clinicId } = membership;
      // Recheck at entry: the picker could have been open during revocation or
      // could have loaded from the trusted cache before reconnecting.
      const revocation = navigator.onLine ? captureClinicRevocation(sessionUser.uid, clinicId) : null;
      const role = revocation
        ? await confirmClinicMembership(sessionUser.uid, clinicId).catch(() => null)
        : getDevicePreference() === 'trusted' && !isClinicAccessRevoked(sessionUser.uid, clinicId) ? membership.role : null;
      if (leaving.current || !mutationScope.isCurrent(captured)) return;
      if (!role || (revocation && !revocation.isCurrent())) {
        triggerToast('Clinic access has not been confirmed. Reconnect and try again.');
        return;
      }
      mutationScope.invalidate();
      setCurrentClinicId(clinicId);
      setCurrentClinicName(membership.clinicName);
      setCurrentClinicRole(role);
      setPatientToOpen(null); setSearchQuery('');
      setCurrentUser(`${membership.clinicName} (${sessionUser?.email || ''})`);
      setActiveTab('dashboard');
      setPatients([]);
      setInventory([]);
      setConsultations([]);
      setDemoAddedPatients([]);
      setDaybookReview({ scope: '', items: [], busy: false, error: '', partial: false });
      setInviteClinicId('');
      setInviteId('');
      window.history.replaceState({}, '', window.location.pathname);
      triggerToast(`Opening ${membership.clinicName}.`);
    };

    const handleSwitchClinic = () => {
      if (leaving.current) return;
      mutationScope.invalidate();
      setCurrentClinicId(null);
      setCurrentClinicName('');
      setCurrentClinicRole(null);
      setPatientToOpen(null); setSearchQuery('');
      setSidebarOpen(false);
      setShortcut(null);
      setTreatmentLink(null);
      setCurrentUser(sessionUser ? `${sessionUser.displayName} (${sessionUser.email})` : null);
      setActiveTab('dashboard');
      setPatients([]);
      setInventory([]);
      setConsultations([]);
      setDemoAddedPatients([]);
      setDaybookReview({ scope: '', items: [], busy: false, error: '', partial: false });
    };

    const handleRenameClinic = async (name: string) => {
      if (leaving.current || !mutationScope.isCurrent(workspaceGeneration)) throw new Error('Workspace is closing.');
      const captured = mutationScope.capture();
      if (!currentClinicId) throw new Error('No clinic is selected.');
      const clinicName = await renameClinic(currentClinicId, name);
      if (!mutationScope.isCurrent(captured)) return;
      setCurrentClinicName(clinicName);
      setCurrentUser(`${clinicName} (${sessionUser?.email || ''})`);
    };

    if (!isAuthenticated) {
    return (
      <>
      {deviceNotice && <p role="alert" className="bg-warning-tint p-3 text-center text-sm text-warning-text-max">{deviceNotice}</p>}
      {loggingOut ? <p role="status" className="p-4 text-center">Signing out…</p> : <LoginScreen
        onLoginSuccess={(user) => {
          if (leaving.current) return;
          mutationScope.invalidate();
          setPatientToOpen(null); setSearchQuery('');
          setSessionUser(user);
          setCurrentUser(user.isDemo ? `Demo Clinic (${user.email})` : `${user.displayName} (${user.email})`);
          const inviteUrl = new URL(window.location.href);
          setInviteClinicId(inviteUrl.searchParams.get('inviteClinic') || '');
          setInviteId(inviteUrl.searchParams.get('invite') || '');

          // Clear previous visible data immediately before clinic-scoped sync loads.
          // The demo workspace has no cloud backend, so keep its seeded records.
          if (user.isDemo) {
            setCurrentClinicId('demo-clinic');
            setCurrentClinicName('Demo Clinic');
            setCurrentClinicRole(null);
          } else {
            setCurrentClinicId(null);
            setCurrentClinicName('');
            setCurrentClinicRole(null);
            setPatients([]);
            setInventory([]);
            setConsultations([]);
          }

          setIsAuthenticated(true);
          triggerToast(user.isDemo ? 'Demo workspace ready.' : 'Signed in. Choose a clinic or accept an invitation.');
        }}
      />}
      </>
    );
  }

  if (!currentClinicId && sessionUser) {
    return (
      <ClinicWorkspaceScreen
        key={sessionUser.uid}
        user={sessionUser}
        invitationClinicId={inviteClinicId}
        invitationId={inviteId}
        notice={successToast}
        onSelectClinic={handleSelectClinic}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-canvas font-sans"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !mobileMenuOpen) return;
        closeMobileNavigation();
      }}>
      {/* Overlay for mobile devices */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-slate-900/50 z-40 md:hidden backdrop-blur-sm transition-opacity"
          onClick={closeMobileNavigation}
        />
      )}

      <Sidebar
        activeTab={activeTab} 
        setActiveTab={tab => {
          if (mobileMenuOpen) navigationFocus.current = 'module';
          navigateTo(tab);
        }}
        isOpen={sidebarOpen} 
        setIsOpen={setSidebarOpen}
        onCloseNavigation={closeMobileNavigation}
        currentUser={currentUser}
        currentClinicName={currentClinicName}
        currentClinicRole={currentClinicRole}
        isDemo={sessionUser?.isDemo ?? false}
        canOpenClose={canOpenClose}
        aiEnabled={aiEnabled}
        onSwitchClinic={handleSwitchClinic}
        onLogout={handleLogout}
        onOpenQuickSearch={() => setQuickSearchOpen(true)}
      />

      <div inert={mobileMenuOpen} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          toggleSidebar={() => sidebarOpen ? closeMobileNavigation() : setSidebarOpen(true)}
          sidebarOpen={sidebarOpen}
          clinicName={currentClinicName}
          filterLabel={listReplaced || (activeShortcut?.kind === 'record-visit' && canChangeRecords) ? undefined : filterLabels[activeTab]}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          assistantAction={assistantAllowed ? <WorkspaceAssistant
            key={assistantScopeKey} schedule={assistantSchedule} canEdit={assistantCanEdit}
            onNavigate={navigateTo} onReview={reviewAssistantReschedule}
            onCountInventory={countAssistantInventory}
            onClinicQuery={!isDemoWorkspace && workspaceAIPreviewAvailable() ? chatWithClinicQuery : undefined}
            onDailyBriefing={!isDemoWorkspace && workspaceAIPreviewAvailable() ? briefingForClinic : undefined}
            onLookup={!isDemoWorkspace && assistantToolEndpoint(assistantWorker) ? lookupAssistantTool : undefined}
            onOpenPerson={openAssistantPerson}
          /> : undefined}
        />

        <main ref={mainPane} tabIndex={-1} className="flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-5">
          <div className="mx-auto w-full max-w-[1450px]">
            {renderContent()}
          </div>
        </main>
        {successToast && (
          <div id="workspace-toast" role="status" className="pointer-events-none flex shrink-0 items-center gap-3 bg-[#173b36] px-4 py-2 text-white">
            <Sparkles className="h-4 w-4 shrink-0 text-[#9ef2d8]" aria-hidden="true" />
            <span className="text-[13px] font-medium">{successToast}</span>
          </div>
        )}
      </div>
      <QuickSearchPalette
        open={quickSearchOpen}
        patients={patients}
        inventory={inventory}
        onClose={() => setQuickSearchOpen(false)}
        onSelectPatient={patient => {
          if (!navigateTo('patients')) return;
          setPatientToOpen(patient);
          setPatientDossierView('Overview');
          setPatientJumpSeq(n => n + 1);
        }}
        onSelectInventoryItem={item => {
          openShortcut('inventory', { kind: 'stock-item', itemCode: item.itemCode, seq: Date.now() });
        }}
        onNavigate={tab => navigateTo(tab)}
      />
    </div>
  );
}
