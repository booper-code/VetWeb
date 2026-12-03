import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const source = `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { ClinicWorkspaceScreen } from '@/components/ClinicWorkspaceScreen';
  import { ClinicTeamView } from '@/components/ClinicTeamView';
  import { AuditLogView } from '@/components/AuditLogView';
  import { AILaboratoryView } from '@/components/AILaboratoryView';
  import { Sidebar } from '@/components/Sidebar';
  import { Header } from '@/components/Header';
  import { InventoryControlView } from '@/components/InventoryControlView';
  import { PatientRecordsView } from '@/components/PatientRecordsView';

  const scenario = new URLSearchParams(location.search);
  const user = { uid: 'fixture', displayName: 'Theme Fixture',
    email: scenario.has('long-email') ? 'longfirstnameandlastnamewithnobreaks@localfixture.example.test' : 'local-fixture@example.test' };
  function Fixture() {
    const [clinic, setClinic] = useState(null);
    const [search, setSearch] = useState('');
    const [tab, setTab] = useState('team');
    const [open, setOpen] = useState(false);
    if (!clinic) return <ClinicWorkspaceScreen user={user}
      invitationClinicId="fixture-clinic" invitationId="fixture-invitation"
      onSelectClinic={choice => { setClinic(choice); setTab(choice.role === 'owner' ? 'team' : 'settings'); }} onLogout={() => {}} />;
    return <div className="flex min-h-screen bg-canvas">
      <Sidebar currentUser={user.displayName} currentClinicName={clinic.clinicName} currentClinicRole={clinic.role}
         activeTab={tab} setActiveTab={setTab} isOpen={open} setIsOpen={setOpen} aiEnabled isDemo={false}
        onLogout={() => setClinic(null)} onSwitchClinic={() => setClinic(null)} />
      <div className="min-w-0 flex-1">
         <Header toggleSidebar={() => setOpen(!open)} sidebarOpen={open} searchQuery={search} setSearchQuery={setSearch}
           currentClinicRole={clinic.role} onRecordVisit={() => {}} canEdit />
        <main className="p-4">
          {clinic.role === 'owner' && tab === 'team' && <ClinicTeamView clinicId={clinic.clinicId} clinicName={clinic.clinicName}
             role={clinic.role} user={user} triggerToast={() => {}} />}
           {tab === 'audit' && <AuditLogView clinicId={clinic.clinicId} searchQuery={search} />}
           {tab === 'laboratory' && <AILaboratoryView triggerToast={() => {}} />}
           {clinic.role === 'member' && <p role="status">Member workspace</p>}
        </main>
      </div>
    </div>;
  }
  function InventoryFixture() {
    const [items, setItems] = useState([{ itemCode: 'FIXTURE-1', itemName: 'Fictional stock',
      category: 'Supplies', stock: 1, threshold: 0, sellingPrice: 10, buyingPrice: 5, revision: 1 }]);
    window.changeFixtureItem = remove => setItems(rows => remove ? [] :
      rows.map(row => ({ ...row, revision: row.revision + 1, itemName: 'Fictional renamed stock' })));
    return <InventoryControlView clinicName="Fixture clinic" inventory={items} searchQuery=""
      initialItemCode={scenario.has('vanished') ? 'REMOVED' : undefined} canEdit={!scenario.has('read-only')}
      triggerToast={() => {}} onAddInventoryItem={async () => {}} onUpdateInventoryItem={async () => {}}
      onDeleteInventoryItem={async () => { throw new Error('Unexpected deletion'); }} />;
  }
  const patient = { id: 'P-1', name: 'Former name', ownerName: 'Former guardian', ownerContact: '09111111111',
    revision: 1, status: 'Outpatient', species: 'Canine', breed: 'Aspin', gender: 'Unknown', weight: 10, balance: 0 };
  const freshPatient = { ...patient, revision: 2, name: 'Current name', ownerName: 'Current guardian', ownerContact: '09222222222' };
  const billingGateway = {
    pending: async () => null,
    history: async () => ({ entries: [], next: null }),
  };
  function PatientFixture() {
    const [listed, setListed] = useState(patient);
    const [picker, setPicker] = useState(null);
    window.listFixturePatient = revision => setListed({ ...patient, revision });
    return <>
      <button onClick={event => setPicker({ origin: event.currentTarget })}>Start fixture visit</button>
      <PatientRecordsView patients={[listed]} clinicId="fixture-clinic" clinicName="Fixture clinic"
        staffUid={user.uid} staffName={user.displayName}
        online canEdit searchQuery="" inventory={[]} consultations={[]} demoBookings={[]} visitPicker={picker}
        billingGateway={billingGateway}
        onFinishVisitPicker={() => setPicker(null)} triggerToast={() => {}}
        onSaveConsultation={async (_patient, draft) => {
          window.visitFixtureWrites++;
          if (!scenario.has('focused-visit')) throw new Error('Unexpected visit write');
          window.savedFixtureVisit = {
            ...draft, patientId: patient.id, patient: patient.name, date: '2026-11-19', status: 'Completed',
          };
          return true;
        }}
        onUpdatePatient={async (draft, reportError) => {
          reportError('Profile draft revision: ' + draft.revision);
          return false;
        }}
        patientSearch={{ online: true, isCurrent: () => true, scopeKey: 'fixture',
          load: async () => ({ rows: [freshPatient], next: null }),
          loadPatient: async (id, current, forVisit) => id === patient.id && current() && forVisit ? freshPatient : null }} />
    </>;
  }
  if (scenario.has('loading')) window.fixtureLoad = new Promise(resolve => { window.releaseFixtureLoad = resolve; });
  window.visitFixtureWrites = 0;
  createRoot(document.getElementById('theme-fixture')).render(scenario.has('inventory-review') ? <InventoryFixture /> :
    scenario.has('patient-review') ? <PatientFixture /> : <Fixture />);
`;

const adapters = {
  '@/lib/clinics': `
    const unavailable = async () => { throw new Error('No writes in the theme fixture'); };
    export { listUserClinics } from 'real-membership-reader';
    export async function listClinicMembers() {
      return [{ uid: 'fixture', displayName: 'Theme Fixture', email: 'local-fixture@example.test', role: 'owner' }];
    }
    export async function listClinicInvitations() { return []; }
    export async function subscribeClinicImageUploads(_clinicId, onValue) { onValue(true); return () => {}; }
     export async function getClinicInvitation() { return null; }
     export const acceptClinicInvitation = unavailable, createClinic = unavailable,
       createClinicInvitation = unavailable, removeClinicMember = unavailable,
       revokeClinicInvitation = unavailable, setClinicImageUploadsEnabled = unavailable;
  `,
  '@/lib/invitation-verification': `
     export async function refreshInvitationVerification() { return new URLSearchParams(location.search).has('invalid-invite'); }
    export async function sendInvitationVerification() {}
    export function verificationErrorMessage() { return 'Simulated verification error'; }
  `,
  '@/lib/firebase': `
    export async function initializeFirebase() {
      const user = { uid: 'fixture' };
      return { db: {}, auth: { currentUser: user, onAuthStateChanged: callback => { callback(user); return () => {}; } }, firestore: {
        orderBy: () => null, limit: () => null, startAfter: () => null,
        where: (...where) => where, documentId: () => 'documentId',
        collection: (_db, ...path) => path.join('/'), query: (path, ...constraints) =>
          constraints.some(value => value?.[0] === 'documentId') && path.endsWith('/consultations')
            ? path + '/focused' : path,
        doc: (_db, ...path) => path.join('/'),
        onSnapshot: (path, _options, callback, onError) => {
          if (new URLSearchParams(location.search).has('focused-visit')) {
            const metadata = { fromCache: false, hasPendingWrites: false };
            if (path.endsWith('/workspaceConfig/consultationHistory')) {
              callback({ data: () => undefined, metadata });
              return () => {};
            }
            if (path.endsWith('/consultations/focused') && window.savedFixtureVisit) {
              const visit = window.savedFixtureVisit;
              callback({ docs: [{ id: visit.operationId, data: () => visit }], size: 1, metadata });
              return () => {};
            }
            if (path.endsWith('/consultations') || path.endsWith('/appointments')) {
              callback({ docs: [], size: 0, metadata });
              return () => {};
            }
          }
          if (path !== 'clinics/fixture-clinic/patients') throw new Error('Unexpected fixture subscription');
          window.confirmFixturePatient = row => callback({
            docs: row ? [{ id: 'P-1', data: () => row }] : [],
            metadata: { fromCache: false, hasPendingWrites: false },
          });
          window.denyFixturePatient = () => onError(Object.assign(new Error('Fixture access denied'), { code: 'permission-denied' }));
          return () => { delete window.confirmFixturePatient; delete window.denyFixturePatient; };
        },
        getDocs: async path => {
          if (path === 'users/fixture/clinics') {
            await window.fixtureLoad;
            const query = new URLSearchParams(location.search);
            if (!window.recoverMemberships && (query.has('load-error') || window.failMemberships)) {
              throw new Error('Simulated unavailable clinic list');
            }
            const fromCache = query.has('cache-empty') && (!window.recoverMemberships || !navigator.onLine);
            const hasPendingWrites = query.has('pending-empty');
            const docs = fromCache || hasPendingWrites || query.has('empty') ? [] : [
              { id: 'fixture-clinic', data: () => ({ clinicName: 'Old owner clinic name', role: 'owner' }) },
              { id: 'member-clinic', data: () => ({ clinicName: 'Member clinic', role: 'member' }) },
            ];
            return { docs, metadata: { fromCache, hasPendingWrites } };
          }
          return { size: 1, docs: [{ id: 'fixture-audit', data: () => ({
            actorUid: 'fixture', action: 'save', entityType: 'patients', entityId: 'fixture-patient', seq: 1,
          }) }] };
        },
        getDoc: async path => ({
          exists: () => path === 'clinics/fixture-clinic',
          data: () => ({ name: 'Owner clinic' }),
        }),
        getDocFromServer: async path => {
          const roles = {
            'clinics/fixture-clinic/members/fixture': 'owner',
            'clinics/member-clinic/members/fixture': 'member',
          };
          const role = roles[path];
          return { exists: () => Boolean(role), metadata: { hasPendingWrites: false }, data: () => ({ role }) };
        },
      } };
    }
  `,
};

export async function buildThemeWorkspaceFixture() {
  const output = await build({
    stdin: { contents: source, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_FIREBASE_STAGING_CONFIG': 'undefined',
      'process.env.NEXT_PUBLIC_IMAGE_WORKER_URL': '""',
    },
    plugins: [{
      name: 'theme-fixture-local-adapters',
      setup(build) {
        build.onResolve({ filter: /^@\/lib\/(clinics|invitation-verification|firebase)$/ }, args =>
          ({ path: args.path, namespace: 'theme-adapter' }));
        build.onResolve({ filter: /^real-membership-reader$/ }, () =>
          ({ path: fileURLToPath(new URL('../../lib/clinics.ts', import.meta.url)) }));
        build.onLoad({ filter: /.*/, namespace: 'theme-adapter' }, args => ({ contents: adapters[args.path], loader: 'js' }));
      },
    }],
  });
  return output.outputFiles[0].text;
}
