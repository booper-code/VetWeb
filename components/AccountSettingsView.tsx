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
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-content-heading">Account Settings</h2>
        <p className="text-content-hint font-medium">Manage this clinic&apos;s name and the account you sign in with.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CLINIC PROFILE */}
        <div className="bg-panel p-6 rounded-2xl border border-outline-soft shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="text-brand-text w-5 h-5" />
              <h3 className="text-lg font-bold text-content-heading">Clinic Profile</h3>
            </div>
            <p className="text-sm text-content-secondary leading-relaxed">
              {canManageClinic
                ? 'The clinic name appears on the sidebar, invitations, and exported records.'
                : 'Clinic access is required to rename this clinic.'}
            </p>

            <div className="space-y-2">
              <label htmlFor="clinicName" className="text-[10px] font-bold text-content-faint uppercase tracking-wider block">
                Clinic Name
              </label>
              <input
                id="clinicName"
                type="text"
                maxLength={100}
                value={draftName}
                disabled={!canManageClinic || isSavingName}
                onChange={event => setNameDraft(event.target.value)}
                placeholder="e.g. Biñan Animal Clinic"
                className="w-full p-2.5 bg-field-subtle border border-field-outline rounded-xl text-xs font-bold text-content-title outline-none focus:ring-2 focus:ring-teal-500 disabled:text-content-hint disabled:cursor-not-allowed"
              />

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-content-faint">
                  Your access · <span className="text-brand-text-strong">{isDemo ? 'demo' : role || 'unknown'}</span>
                </span>
                {clinicId && (
                  <span className="text-[10px] font-mono text-slate-300 truncate max-w-[45%]" title={clinicId}>
                    {clinicId}
                  </span>
                )}
              </div>

              {nameError && (
                <p className="text-xs font-bold text-danger-text bg-danger-wash border border-danger-stroke rounded-xl px-3 py-2">
                  {nameError}
                </p>
              )}
            </div>
          </div>

          {canManageClinic ? (
            <button
              type="button"
              onClick={handleSaveName}
              disabled={isSavingName || !hasNameChange}
              className="w-full bg-teal-600 hover:bg-teal-700 text-white font-bold py-3 rounded-xl text-sm transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSavingName ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Save Clinic Name
            </button>
          ) : (
            <p className="text-[11px] text-content-faint font-medium text-center">
              {isDemo ? 'Demo workspace — changes are not saved.' : 'Clinic access is required to rename this clinic.'}
            </p>
          )}
        </div>

        {/* SIGN-IN */}
        <div className="bg-panel p-6 rounded-2xl border border-outline-soft shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound className="text-content-copy w-5 h-5" />
              <h3 className="text-lg font-bold text-content-heading">Sign-in &amp; Security</h3>
            </div>
            <p className="text-sm text-content-secondary leading-relaxed">
              Clinic access is tied to this login. Your role can differ between clinics.
            </p>
            {isDemo && <p className="text-xs text-content-hint">
              Password reset is unavailable in the offline demo.
            </p>}

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-content-faint uppercase tracking-wider block">
                Login Email
              </label>
              <div className="w-full p-2.5 bg-panel-raised border border-outline-soft rounded-xl text-xs font-bold text-content-hint flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-content-faint shrink-0" />
                <span className="truncate">{email || 'No email detected'}</span>
              </div>

              {displayName && (
                <>
                  <label className="text-[10px] font-bold text-content-faint uppercase tracking-wider block pt-1">
                    Display Name
                  </label>
                  <div className="w-full p-2.5 bg-panel-raised border border-outline-soft rounded-xl text-xs font-bold text-content-hint truncate">
                    {displayName}
                  </div>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handlePasswordReset}
            disabled={isDemo || !email || isSendingReset}
            className="w-full bg-panel-raised hover:bg-panel-pressed text-content-heading font-bold py-3 rounded-xl text-sm transition-all border border-outline-soft disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
          >
            {isSendingReset && <Loader2 className="w-4 h-4 animate-spin" />}
            Send Password Reset Email
          </button>
        </div>
      </div>

      {/* CLINIC BACKUP */}
      {canManageClinic && (
        <div className="bg-panel p-6 rounded-2xl border border-outline-soft shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Database className="w-5 h-5 text-brand-text shrink-0 mt-0.5" />
            <div>
              <h3 className="text-lg font-bold text-content-heading">Clinic records export</h3>
              <p className="text-sm text-content-secondary leading-relaxed mt-1">
                Download selected clinic records as an unencrypted JSON file. Pay rates and payroll records are
                included only in an Owner export. Run it online when clinic edits are paused, and move the file to
                restricted, encrypted storage. This is not a full backup: image files, sign-in accounts, and some
                Firestore data are not included. There is no in-app restore.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleBackup}
            disabled={isExportingBackup}
            className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {isExportingBackup ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download records JSON
          </button>
        </div>
      )}

      {/* DANGER ZONE */}
      <div className="bg-panel p-6 rounded-2xl border border-danger-stroke shadow-sm">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-danger-mark shrink-0 mt-0.5" />
          <div>
            <h3 className="text-lg font-bold text-content-heading">Account deletion</h3>
            <p className="text-sm text-content-secondary leading-relaxed mt-1">
              Disabled for now. Deleting the clinic owner’s login could leave the clinic without anyone able to manage its members.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
