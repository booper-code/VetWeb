"use client";

import { useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, Database, Download, KeyRound, Loader2, Mail } from 'lucide-react';
import { initializeFirebase } from '@/lib/firebase';
import { exportClinicBackup } from '@/lib/backup';
import type { ClinicRole } from '@/types';

export const AccountSettingsView = ({
  clinicId,
  clinicName,
  role,
  email,
  displayName,
  isDemo,
  onRenameClinic,
  triggerToast
}: {
  clinicId: string | null;
  clinicName: string;
  role: ClinicRole | null;
  email: string;
  displayName: string;
  isDemo: boolean;
  onRenameClinic: (name: string) => Promise<void>;
  triggerToast: (msg: string) => void;
}) => {
  // `null` means "no unsaved edit", so the field always reflects the saved name
  // without syncing state from props inside an effect.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [isSavingName, setIsSavingName] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [nameError, setNameError] = useState('');

  const draftName = nameDraft ?? clinicName;
  const canManageClinic = !isDemo && role !== null && Boolean(clinicId);
  const hasNameChange = draftName.trim() !== clinicName && draftName.trim().length > 0;

  const handleSaveName = async () => {
    const nextName = draftName.trim();
    if (!nextName) {
      setNameError('Clinic name cannot be empty.');
      return;
    }

    setIsSavingName(true);
    setNameError('');
    try {
      await onRenameClinic(nextName);
      setNameDraft(null);
      triggerToast('Clinic name updated.');
    } catch (error) {
      console.error('[Account settings] Failed to rename clinic:', error);
      setNameError(error instanceof Error ? error.message : 'Could not save the clinic name.');
    } finally {
      setIsSavingName(false);
    }
  };

  const handlePasswordReset = async () => {
    // The offline demo has no Firebase account, so never initialize the SDK.
    if (isDemo) {
      triggerToast('Password reset is unavailable in the offline demo.');
      return;
    }
    if (!email) {
      triggerToast('No account email detected.');
      return;
    }

    setIsSendingReset(true);
    try {
      const { sendPasswordResetEmail } = await import('firebase/auth');
      const { auth } = await initializeFirebase();
      await sendPasswordResetEmail(auth, email);
      triggerToast(`Password reset email sent to ${email}.`);
    } catch (error) {
      console.error('[Account settings] Password reset failed:', error);
      triggerToast(error instanceof Error ? error.message : 'Failed to send password reset email.');
    } finally {
      setIsSendingReset(false);
    }
  };

  const handleBackup = async () => {
    if (!clinicId) return;
    setIsExportingBackup(true);
    try {
      const result = await exportClinicBackup({ clinicId, clinicName, role });
      triggerToast(`JSON export downloaded: ${result.documentCount} documents across ${result.collectionCount} record collections.`);
    } catch (error) {
      console.error('[Account settings] Backup failed:', error);
      triggerToast(error instanceof Error && error.message.startsWith('Export stopped:') ? error.message
        : 'Could not export clinic records. Check your connection and clinic access, then try again.');
    } finally {
      setIsExportingBackup(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="vc-page-heading">
        <div>
          <p className="vc-kicker">Administration / account</p>
          <h1>My account</h1>
          <p>Manage this clinic&apos;s name and the account you sign in with.</p>
        </div>
        <div className="vc-lead-action flex flex-wrap gap-2">
          <span className="vc-badge vc-badge-teal">{isDemo ? 'Demo workspace' : role || 'No clinic role'}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* CLINIC PROFILE */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-brand-text" aria-hidden="true" />
              <h2>Clinic profile</h2>
            </div>
          </div>
          <p className="vc-note">
            {canManageClinic
              ? 'The clinic name appears on the sidebar, invitations, and exported records.'
              : 'Clinic access is required to rename this clinic.'}
          </p>

          <div className="space-y-2">
            <label htmlFor="clinicName" className="vc-label">
              Clinic Name
              <input
                id="clinicName"
                type="text"
                maxLength={100}
                value={draftName}
                disabled={!canManageClinic || isSavingName}
                onChange={event => setNameDraft(event.target.value)}
                placeholder="e.g. Biñan Animal Clinic"
                className="vc-input font-bold disabled:cursor-not-allowed"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-content-faint">
                Your access · <span className="text-brand-text-strong">{isDemo ? 'demo' : role || 'unknown'}</span>
              </span>
              {clinicId && (
                <span className="max-w-full truncate font-mono text-[10px] text-content-faint" title={clinicId}>
                  {clinicId}
                </span>
              )}
            </div>

            {nameError && (
              <p role="alert" className="rounded-[11px] border border-danger-stroke bg-danger-wash px-3 py-2 text-xs font-bold text-danger-text">
                {nameError}
              </p>
            )}
          </div>

          {canManageClinic ? (
            <button
              type="button"
              onClick={handleSaveName}
              disabled={isSavingName || !hasNameChange}
              className="vc-btn vc-btn-primary w-full"
            >
              {isSavingName ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              Save Clinic Name
            </button>
          ) : (
            <p className="vc-note text-center">
              {isDemo ? 'Demo workspace — changes are not saved.' : 'Clinic access is required to rename this clinic.'}
            </p>
          )}
        </section>

        {/* SIGN-IN */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-content-copy" aria-hidden="true" />
              <h2>Sign-in &amp; security</h2>
            </div>
          </div>
          <p className="vc-note">
            Clinic access is tied to this login. Your role can differ between clinics.
          </p>
          {isDemo && <p className="vc-note">
            Password reset is unavailable in the offline demo.
          </p>}

          <div className="space-y-2">
            <label className="vc-label">
              Login Email
              <span className="block rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                <span className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-content-faint" aria-hidden="true" />
                  <span className="truncate">{email || 'No email detected'}</span>
                </span>
              </span>
            </label>

            {displayName && (
              <label className="vc-label">
                Display Name
                <span className="block truncate rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                  {displayName}
                </span>
              </label>
            )}
          </div>

          <button
            type="button"
            onClick={handlePasswordReset}
            disabled={isDemo || !email || isSendingReset}
            className="vc-btn w-full"
          >
            {isSendingReset && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Send Password Reset Email
          </button>
        </section>
      </div>

      {/* CLINIC BACKUP */}
      {canManageClinic && (
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <h2>Clinic records export</h2>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Database className="mt-0.5 h-5 w-5 shrink-0 text-brand-text" aria-hidden="true" />
              <p className="text-sm text-content-secondary">
                Download selected clinic records as an unencrypted JSON file. Pay rates and payroll records are
                included only in an Owner export. Run it online when clinic edits are paused, and move the file to
                restricted, encrypted storage. This is not a full backup: image files, sign-in accounts, and some
                Firestore data are not included. There is no in-app restore.
              </p>
            </div>
            <button
              type="button"
              onClick={handleBackup}
              disabled={isExportingBackup}
              className="vc-btn shrink-0"
            >
              {isExportingBackup ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              Download records JSON
            </button>
          </div>
        </section>
      )}

      {/* DANGER ZONE */}
      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-danger-mark" aria-hidden="true" />
            <h2>Account deletion</h2>
          </div>
          <span className="vc-badge vc-badge-red">Disabled</span>
        </div>
        <p className="vc-note">
          Disabled for now. Deleting the clinic owner’s login could leave the clinic without anyone able to manage its members.
        </p>
      </section>
    </div>
  );
};
