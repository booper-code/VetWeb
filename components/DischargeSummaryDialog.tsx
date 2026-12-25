"use client";

import { useEffect, useId, useRef, useState } from 'react';
import { Download, Loader2, PlusCircle, Printer, Trash2, X } from 'lucide-react';
import type { ClinicLetterhead, Consultation, PatientRecord, UserAccountProfile } from '@/types';
import type { PrescriptionVetOption } from '@/components/PrescriptionDialog';
import {
  buildDischargeDraft,
  exportDischargeSummaryPdf,
  printDischargeSummaryDocument,
  type DischargeSummaryData,
} from '@/lib/documents';

export function DischargeSummaryDialog({
  clinicName,
  letterhead,
  patient,
  visit,
  veterinarians,
  userProfile,
  onClose,
  triggerToast,
}: {
  clinicName: string;
  letterhead: ClinicLetterhead;
  patient: PatientRecord;
  visit?: Consultation;
  veterinarians: PrescriptionVetOption[];
  userProfile?: UserAccountProfile;
  onClose: () => void;
  triggerToast: (message: string) => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const userSignature = userProfile?.signatureDataUrl ?? null;

  const matchedVet = veterinarians.find(
    vet => (patient.attendingVetId && vet.id === patient.attendingVetId)
      || (patient.attendingVetName && vet.name === patient.attendingVetName)
      || (visit?.staffName && vet.name === visit.staffName),
  );
  const initialVet = userProfile?.displayName?.trim() && (userProfile.prcLicense || userSignature)
    ? { name: userProfile.displayName.trim(), prcLicense: userProfile.prcLicense ?? '' }
    : matchedVet;

  const [draft, setDraft] = useState<DischargeSummaryData>(() =>
    buildDischargeDraft({ clinicName, letterhead, patient, visit, vet: initialVet }),
  );
  const [selectedVetId, setSelectedVetId] = useState(matchedVet?.id ?? '');
  const [includeSignature, setIncludeSignature] = useState(Boolean(userSignature));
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
      }));
      return;
    }
    const vet = veterinarians.find(entry => entry.id === vetId);
    if (!vet) return;
    setDraft(prev => ({
      ...prev,
      vetName: vet.name,
      prcLicense: vet.prcLicense ?? '',
    }));
  };

  const addMedication = () => {
    setDraft(prev => ({
      ...prev,
      medications: [...prev.medications, { id: `dc-${crypto.randomUUID()}`, name: '', quantity: '1', sig: '' }],
    }));
  };

  const updateMedication = (id: string, patch: Partial<DischargeSummaryData['medications'][number]>) => {
    setDraft(prev => ({
      ...prev,
      medications: prev.medications.map(item => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeMedication = (id: string) => {
    setDraft(prev => ({
      ...prev,
      medications: prev.medications.filter(item => item.id !== id),
    }));
  };

  const effectiveDraft: DischargeSummaryData = {
    ...draft,
    signatureDataUrl: includeSignature && userSignature ? userSignature : undefined,
  };

  const handleExportPdf = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportDischargeSummaryPdf(effectiveDraft);
      triggerToast('Discharge summary PDF exported.');
    } catch (error) {
      console.error('[Discharge] PDF export failed:', error);
      triggerToast('Could not export the discharge summary PDF.');
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    printDischargeSummaryDocument(effectiveDraft);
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
      <div className="flex max-h-[90vh] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-hairline bg-panel px-4 py-3 sm:px-6">
          <div>
            <p className="vc-kicker">Client Handout</p>
            <h2 id={titleId} className="text-lg font-extrabold text-content-heading">
              Discharge &amp; Home Care Summary — {patient.name}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close discharge summary dialog" className="vc-btn p-2">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6">
          {/* Patient & visit metadata */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="vc-label">
              Owner
              <input type="text" className="vc-input" value={draft.ownerName} onChange={e => setDraft(p => ({ ...p, ownerName: e.target.value }))} />
            </label>
            <label className="vc-label">
              Pet Name
              <input type="text" className="vc-input" value={draft.petName} onChange={e => setDraft(p => ({ ...p, petName: e.target.value }))} />
            </label>
            <label className="vc-label">
              Date
              <input type="text" className="vc-input" value={draft.date} onChange={e => setDraft(p => ({ ...p, date: e.target.value }))} />
            </label>
            <label className="vc-label">
              Species / Breed
              <input type="text" className="vc-input" value={draft.speciesBreed} onChange={e => setDraft(p => ({ ...p, speciesBreed: e.target.value }))} />
            </label>
            <label className="vc-label">
              Pet&apos;s Age
              <input type="text" className="vc-input" value={draft.petAge} placeholder="e.g. 2 yrs 4 mos" onChange={e => setDraft(p => ({ ...p, petAge: e.target.value }))} />
            </label>
            <label className="vc-label">
              Body Weight
              <input type="text" className="vc-input" value={draft.bodyWeight} placeholder="e.g. 8.5 kgs" onChange={e => setDraft(p => ({ ...p, bodyWeight: e.target.value }))} />
            </label>
          </section>

          {/* Visit summary */}
          <section className="space-y-3">
            <label className="vc-label">
              Summary of visit / findings (owner-friendly)
              <textarea
                rows={3}
                className="vc-input"
                value={draft.visitSummary}
                placeholder="Brief summary of today's visit or procedure for the pet owner..."
                onChange={e => setDraft(p => ({ ...p, visitSummary: e.target.value }))}
              />
            </label>
          </section>

          {/* Take-home medications */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-content-heading">Take-Home Medications</h3>
              <button type="button" onClick={addMedication} className="vc-btn text-xs">
                <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" /> Add medication
              </button>
            </div>
            {draft.medications.length === 0 ? (
              <p className="vc-note">No take-home medications listed. Click &ldquo;Add medication&rdquo; if needed.</p>
            ) : (
              <div className="space-y-2">
                {draft.medications.map((item, idx) => (
                  <div key={item.id} className="grid grid-cols-1 gap-2 rounded-lg border border-outline-soft bg-panel-subtle p-2.5 sm:grid-cols-[1fr_90px_1.4fr_auto] sm:items-end">
                    <label className="vc-label">
                      Medication #{idx + 1}
                      <input type="text" className="vc-input" value={item.name} onChange={e => updateMedication(item.id, { name: e.target.value })} />
                    </label>
                    <label className="vc-label">
                      Qty
                      <input type="text" className="vc-input" value={item.quantity} onChange={e => updateMedication(item.id, { quantity: e.target.value })} />
                    </label>
                    <label className="vc-label">
                      Instructions (how &amp; when to give)
                      <input type="text" className="vc-input" value={item.sig} placeholder="e.g. 1 tablet twice daily after meals for 7 days" onChange={e => updateMedication(item.id, { sig: e.target.value })} />
                    </label>
                    <button type="button" onClick={() => removeMedication(item.id)} aria-label={`Remove medication ${idx + 1}`} className="vc-btn p-2 text-danger-text">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Care & warning signs */}
          <section className="space-y-3">
            <label className="vc-label">
              Feeding, rest &amp; home care instructions
              <textarea
                rows={3}
                className="vc-input"
                value={draft.homeCareInstructions}
                onChange={e => setDraft(p => ({ ...p, homeCareInstructions: e.target.value }))}
              />
            </label>
            <label className="vc-label">
              Warning signs — when to call or return immediately
              <textarea
                rows={2}
                className="vc-input"
                value={draft.warningSigns}
                onChange={e => setDraft(p => ({ ...p, warningSigns: e.target.value }))}
              />
            </label>
            <label className="vc-label">
              Recommended follow-up / return date (optional)
              <input
                type="text"
                className="vc-input"
                value={draft.followUpDate}
                placeholder="e.g. Return in 7 days for recheck / suture removal"
                onChange={e => setDraft(p => ({ ...p, followUpDate: e.target.value }))}
              />
            </label>
          </section>

          {/* Veterinarian & e-signature */}
          <section className="space-y-3 border-t border-hairline pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="vc-label">
                Quick-fill Veterinarian
                <select className="vc-input" value={selectedVetId} onChange={e => handleSelectVet(e.target.value)}>
                  <option value="">Custom / current</option>
                  {userProfile?.displayName && (
                    <option value="__self__">{userProfile.displayName} (My Account)</option>
                  )}
                  {veterinarians.map(vet => (
                    <option key={vet.id} value={vet.id}>
                      {vet.name}{vet.prcLicense ? ` (PRC #${vet.prcLicense})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="vc-label">
                Attending Veterinarian
                <input type="text" className="vc-input" value={draft.vetName} onChange={e => setDraft(p => ({ ...p, vetName: e.target.value }))} />
              </label>
              <label className="vc-label">
                PRC License #
                <input type="text" className="vc-input" value={draft.prcLicense} onChange={e => setDraft(p => ({ ...p, prcLicense: e.target.value }))} />
              </label>
            </div>

            <div className="rounded-lg border border-outline-soft bg-panel-subtle p-3">
              {userSignature ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-content-heading">
                    <input
                      type="checkbox"
                      checked={includeSignature}
                      onChange={e => setIncludeSignature(e.target.checked)}
                      className="h-4 w-4 accent-teal-600"
                    />
                    Include my e-signature on this discharge sheet
                  </label>
                  {includeSignature && (
                    <div className="rounded border border-hairline bg-white px-2.5 py-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={userSignature} alt="Your e-signature" className="max-h-9 max-w-[140px] object-contain" />
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-content-secondary">
                  No e-signature saved on your account yet. Add one in <strong>My account</strong> to stamp it automatically.
                </p>
              )}
            </div>
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline bg-panel px-4 py-3 sm:px-6">
          <button type="button" className="vc-btn" onClick={onClose}>Close</button>
          <button type="button" className="vc-btn" onClick={handlePrint}>
            <Printer className="h-4 w-4" aria-hidden="true" /> Print Summary
          </button>
          <button type="button" className="vc-btn vc-btn-primary" disabled={exporting} onClick={() => void handleExportPdf()}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
            Export PDF
          </button>
        </footer>
      </div>
    </dialog>
  );
}
