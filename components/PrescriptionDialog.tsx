"use client";

import { useEffect, useId, useRef, useState } from 'react';
import { Download, Loader2, PlusCircle, Printer, Trash2, X } from 'lucide-react';
import type { ClinicLetterhead, Consultation, PatientRecord, StaffMember, UserAccountProfile } from '@/types';
import {
  buildPrescriptionDraft,
  exportPrescriptionPdf,
  printPrescriptionDocument,
  type PrescriptionDocumentData,
} from '@/lib/documents';

export type PrescriptionVetOption = Pick<
  StaffMember,
  'id' | 'name' | 'position' | 'active' | 'prcLicense' | 'ptrNumber' | 'tinNumber' | 's2Number'
>;

export function PrescriptionDialog({
  clinicName,
  letterhead,
  patient,
  visit,
  veterinarians,
  userProfile,
  userSignature = null,
  onClose,
  triggerToast,
}: {
  clinicName: string;
  letterhead: ClinicLetterhead;
  patient: PatientRecord;
  visit?: Consultation;
  veterinarians: PrescriptionVetOption[];
  userProfile?: UserAccountProfile;
  userSignature?: string | null;
  onClose: () => void;
  triggerToast: (message: string) => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const resolvedSignature = userProfile?.signatureDataUrl ?? userSignature ?? null;
  const matchedVet = veterinarians.find(
    vet => (patient.attendingVetId && vet.id === patient.attendingVetId)
      || (patient.attendingVetName && vet.name === patient.attendingVetName)
      || (visit?.staffName && vet.name === visit.staffName),
  );
  const hasPersonalVetCreds = Boolean(
    userProfile?.prcLicense?.trim()
    || userProfile?.ptrNumber?.trim()
    || userProfile?.tinNumber?.trim()
    || userProfile?.s2Number?.trim(),
  );
  const initialVet = hasPersonalVetCreds && userProfile?.displayName?.trim()
    ? {
        name: userProfile.displayName.trim(),
        prcLicense: userProfile.prcLicense ?? '',
        ptrNumber: userProfile.ptrNumber ?? '',
        tinNumber: userProfile.tinNumber ?? '',
        s2Number: userProfile.s2Number ?? '',
      }
    : matchedVet;

  const [draft, setDraft] = useState<PrescriptionDocumentData>(() =>
    buildPrescriptionDraft({ clinicName, letterhead, patient, visit, vet: initialVet }),
  );
  const [selectedVetId, setSelectedVetId] = useState(hasPersonalVetCreds ? '__self__' : (matchedVet?.id ?? ''));
  const [includeSignature, setIncludeSignature] = useState(Boolean(resolvedSignature));
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
    };
  }, []);

  const handleSelectVet = (vetId: string) => {
    setSelectedVetId(vetId);
    if (vetId === '__self__' && userProfile) {
      setDraft(prev => ({
        ...prev,
        vetName: userProfile.displayName?.trim() || prev.vetName,
        prcLicense: userProfile.prcLicense ?? '',
        ptrNumber: userProfile.ptrNumber ?? '',
        tinNumber: userProfile.tinNumber ?? '',
        s2Number: userProfile.s2Number ?? '',
      }));
      return;
    }
    const vet = veterinarians.find(entry => entry.id === vetId);
    if (!vet) return;
    setDraft(prev => ({
      ...prev,
      vetName: vet.name,
      prcLicense: vet.prcLicense ?? '',
      ptrNumber: vet.ptrNumber ?? '',
      tinNumber: vet.tinNumber ?? '',
      s2Number: vet.s2Number ?? '',
    }));
  };

  const addItem = () => {
    setDraft(prev => ({
      ...prev,
      items: [...prev.items, { id: `rx-${crypto.randomUUID()}`, name: '', quantity: '1', sig: '' }],
    }));
  };

  const updateItem = (id: string, patch: Partial<PrescriptionDocumentData['items'][number]>) => {
    setDraft(prev => ({
      ...prev,
      items: prev.items.map(item => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeItem = (id: string) => {
    setDraft(prev => ({
      ...prev,
      items: prev.items.filter(item => item.id !== id),
    }));
  };

  const effectiveDraft: PrescriptionDocumentData = {
    ...draft,
    signatureDataUrl: includeSignature && resolvedSignature ? resolvedSignature : undefined,
  };

  const handleExportPdf = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportPrescriptionPdf(effectiveDraft);
      triggerToast('Prescription PDF exported.');
    } catch (error) {
      console.error('[Prescription] PDF export failed:', error);
      triggerToast('Could not export the prescription PDF.');
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    printPrescriptionDocument(effectiveDraft);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      className="daybook-dialog fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-3xl overflow-hidden p-0 text-content-heading shadow-2xl"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-hairline bg-panel px-4 py-3 sm:px-6">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-content-faint">Prescription (Rx)</p>
            <h3 id={titleId} className="text-lg font-bold text-content-title">
              Review &amp; Print Prescription · {patient.name}
            </h3>
          </div>
          <button type="button" aria-label="Close prescription dialog" className="vc-btn vc-btn-sm" onClick={onClose}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-panel-subtle p-4 sm:p-6">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-outline-soft bg-panel p-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="vc-label">
              Date
              <input
                type="text"
                className="vc-input"
                value={draft.date}
                onChange={e => setDraft(prev => ({ ...prev, date: e.target.value }))}
              />
            </label>
            <label className="vc-label">
              Pet&apos;s Age
              <input
                type="text"
                className="vc-input"
                placeholder="e.g. 3 yrs"
                value={draft.petAge}
                onChange={e => setDraft(prev => ({ ...prev, petAge: e.target.value }))}
              />
            </label>
            <label className="vc-label">
              Gender
              <input
                type="text"
                className="vc-input"
                value={draft.gender}
                onChange={e => setDraft(prev => ({ ...prev, gender: e.target.value }))}
              />
            </label>
            <label className="vc-label">
              Body Weight
              <input
                type="text"
                className="vc-input"
                placeholder="e.g. 5 kgs"
                value={draft.bodyWeight}
                onChange={e => setDraft(prev => ({ ...prev, bodyWeight: e.target.value }))}
              />
            </label>
          </div>

          <section className="space-y-3 rounded-xl border border-outline-soft bg-panel p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-content-title">Rx Medications &amp; Sig.</h4>
              <button type="button" className="vc-btn vc-btn-sm" onClick={addItem}>
                <PlusCircle className="h-4 w-4" aria-hidden="true" /> Add medication
              </button>
            </div>
            {draft.items.length === 0 ? (
              <p className="vc-note">No medications listed yet. Click &ldquo;Add medication&rdquo; to add an Rx item.</p>
            ) : (
              <div className="space-y-3">
                {draft.items.map((item, idx) => (
                  <div key={item.id} className="space-y-2 rounded-lg border border-outline-soft bg-panel-subtle p-3">
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="vc-label min-w-0 flex-1 basis-56">
                        {idx + 1}. Medication / Product
                        <input
                          type="text"
                          className="vc-input"
                          placeholder="e.g. Amoxicillin-Clavulanate 250mg Tablet"
                          value={item.name}
                          onChange={e => updateItem(item.id, { name: e.target.value })}
                        />
                      </label>
                      <label className="vc-label w-24">
                        Qty
                        <input
                          type="text"
                          className="vc-input"
                          placeholder="1"
                          value={item.quantity}
                          onChange={e => updateItem(item.id, { quantity: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        aria-label={`Remove medication ${idx + 1}`}
                        className="vc-btn vc-btn-sm vc-btn-danger"
                        onClick={() => removeItem(item.id)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <label className="vc-label">
                      Sig. (Directions)
                      <input
                        type="text"
                        className="vc-input"
                        placeholder="e.g. Give orally 1.2 ml twice a day for 7 days after meal"
                        value={item.sig}
                        onChange={e => updateItem(item.id, { sig: e.target.value })}
                      />
                    </label>
                  </div>
                ))}
              </div>
            )}

            <label className="vc-label">
              Follow-up / Additional instructions
              <textarea
                rows={2}
                className="vc-input resize-y"
                placeholder="e.g. Follow up check up Oct 3 2026 for catheter removal"
                value={draft.followUpNote}
                onChange={e => setDraft(prev => ({ ...prev, followUpNote: e.target.value }))}
              />
            </label>
          </section>

          <section className="space-y-3 rounded-xl border border-outline-soft bg-panel p-4">
            <h4 className="text-sm font-bold text-content-title">Attending Veterinarian &amp; License</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(veterinarians.length > 0 || userProfile?.displayName) && (
                <label className="vc-label">
                  Fill from My Account / clinic roster
                  <select
                    className="vc-input"
                    value={selectedVetId}
                    onChange={e => handleSelectVet(e.target.value)}
                  >
                    <option value="">Custom / manual</option>
                    {userProfile?.displayName && (
                      <option value="__self__">
                        {userProfile.displayName} (My Account{userProfile.prcLicense ? ` · PRC #${userProfile.prcLicense}` : ''})
                      </option>
                    )}
                    {veterinarians.map(vet => (
                      <option key={vet.id} value={vet.id}>
                        {vet.name}{vet.prcLicense ? ` (PRC #${vet.prcLicense})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="vc-label">
                Attending Veterinarian name
                <input
                  type="text"
                  className="vc-input"
                  value={draft.vetName}
                  onChange={e => setDraft(prev => ({ ...prev, vetName: e.target.value }))}
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="vc-label">
                PRC License #
                <input
                  type="text"
                  className="vc-input"
                  value={draft.prcLicense}
                  onChange={e => setDraft(prev => ({ ...prev, prcLicense: e.target.value }))}
                />
              </label>
              <label className="vc-label">
                PTR
                <input
                  type="text"
                  className="vc-input"
                  value={draft.ptrNumber}
                  onChange={e => setDraft(prev => ({ ...prev, ptrNumber: e.target.value }))}
                />
              </label>
              <label className="vc-label">
                TIN
                <input
                  type="text"
                  className="vc-input"
                  value={draft.tinNumber}
                  onChange={e => setDraft(prev => ({ ...prev, tinNumber: e.target.value }))}
                />
              </label>
              <label className="vc-label">
                S2
                <input
                  type="text"
                  className="vc-input"
                  value={draft.s2Number}
                  onChange={e => setDraft(prev => ({ ...prev, s2Number: e.target.value }))}
                />
              </label>
            </div>

            <div className="rounded-lg border border-outline-soft bg-panel-subtle p-3">
              {resolvedSignature ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-content-heading">
                    <input
                      type="checkbox"
                      checked={includeSignature}
                      onChange={e => setIncludeSignature(e.target.checked)}
                      className="h-4 w-4 accent-teal-600"
                    />
                    Include my e-signature on this prescription
                  </label>
                  {includeSignature && (
                    <div className="rounded border border-hairline bg-white px-2.5 py-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={resolvedSignature} alt="Your e-signature" className="max-h-9 max-w-[140px] object-contain" />
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-content-secondary">
                  No e-signature saved on your account yet. Add one in <strong>My account</strong> to stamp it automatically on prescriptions.
                </p>
              )}
            </div>

            <details className="rounded-lg border border-outline-soft bg-panel-subtle p-3">
              <summary className="cursor-pointer text-xs font-bold text-content-secondary">
                Clinic letterhead override ({draft.letterhead.address || 'No address configured yet'})
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="vc-label">
                  Clinic address
                  <input
                    type="text"
                    className="vc-input"
                    value={draft.letterhead.address}
                    onChange={e => setDraft(prev => ({ ...prev, letterhead: { ...prev.letterhead, address: e.target.value } }))}
                  />
                </label>
                <label className="vc-label">
                  Contact #
                  <input
                    type="text"
                    className="vc-input"
                    value={draft.letterhead.phone}
                    onChange={e => setDraft(prev => ({ ...prev, letterhead: { ...prev.letterhead, phone: e.target.value } }))}
                  />
                </label>
                <label className="vc-label">
                  Email
                  <input
                    type="text"
                    className="vc-input"
                    value={draft.letterhead.email}
                    onChange={e => setDraft(prev => ({ ...prev, letterhead: { ...prev.letterhead, email: e.target.value } }))}
                  />
                </label>
              </div>
            </details>
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline bg-panel px-4 py-3 sm:px-6">
          <button type="button" className="vc-btn" onClick={onClose}>Close</button>
          <button type="button" className="vc-btn" onClick={handlePrint}>
            <Printer className="h-4 w-4" aria-hidden="true" /> Print Rx
          </button>
          <button type="button" className="vc-btn vc-btn-primary" disabled={exporting} onClick={() => void handleExportPdf()}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
            Export Rx PDF
          </button>
        </footer>
      </div>
    </dialog>
  );
}
