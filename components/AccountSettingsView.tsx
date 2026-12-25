"use client";

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Mail, Stethoscope } from 'lucide-react';
import { initializeFirebase } from '@/lib/firebase';
import { SignatureManager } from '@/components/SignatureManager';
import type { ClinicRole, UserAccountProfile } from '@/types';

export const AccountSettingsView = ({
  role,
  email,
  displayName,
  isDemo,
  userProfile,
  savedSignature = null,
  onSaveProfile,
  onSaveSignature,
  onRemoveSignature,
  triggerToast
}: {
  role: ClinicRole | null;
  email: string;
  displayName: string;
  isDemo: boolean;
  userProfile?: UserAccountProfile;
  savedSignature?: string | null;
  onSaveProfile?: (patch: Partial<UserAccountProfile>) => Promise<void>;
  onSaveSignature?: (dataUrl: string) => Promise<void>;
  onRemoveSignature?: () => Promise<void>;
  triggerToast: (msg: string) => void;
}) => {
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [profileDraft, setProfileDraft] = useState<{
    displayName: string;
    prcLicense: string;
    ptrNumber: string;
    tinNumber: string;
    s2Number: string;
  } | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  const resolvedSignature = userProfile?.signatureDataUrl ?? savedSignature ?? null;
  const currentProfile = {
    displayName: userProfile?.displayName ?? displayName,
    prcLicense: userProfile?.prcLicense ?? '',
    ptrNumber: userProfile?.ptrNumber ?? '',
    tinNumber: userProfile?.tinNumber ?? '',
    s2Number: userProfile?.s2Number ?? '',
  };
  const form = profileDraft ?? currentProfile;
  const hasProfileChanges = profileDraft !== null && (
    form.displayName.trim() !== currentProfile.displayName.trim()
    || form.prcLicense.trim() !== currentProfile.prcLicense.trim()
    || form.ptrNumber.trim() !== currentProfile.ptrNumber.trim()
    || form.tinNumber.trim() !== currentProfile.tinNumber.trim()
    || form.s2Number.trim() !== currentProfile.s2Number.trim()
  );

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSaveProfile || isSavingProfile) return;
    setIsSavingProfile(true);
    setProfileError('');
    try {
      await onSaveProfile({
        displayName: form.displayName.trim(),
        prcLicense: form.prcLicense.trim(),
        ptrNumber: form.ptrNumber.trim(),
        tinNumber: form.tinNumber.trim(),
        s2Number: form.s2Number.trim(),
      });
      setProfileDraft(null);
      triggerToast(isDemo ? 'Profile updated for this demo session.' : 'Personal profile and credentials saved.');
    } catch (error) {
      console.error('[Account settings] Failed to save profile:', error);
      setProfileError(error instanceof Error ? error.message : 'Could not save your personal profile.');
    } finally {
      setIsSavingProfile(false);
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

  return (
    <div className="min-w-0 space-y-4">
      <div className="vc-page-heading">
        <div>
          <p className="vc-kicker">Personal / account</p>
          <h1>My account</h1>
          <p>Manage your personal sign-in, credentials, and e-signature. Clinic profile and backups live in Clinic setup.</p>
        </div>
        <div className="vc-lead-action flex flex-wrap gap-2">
          <span className="vc-badge vc-badge-teal">{isDemo ? 'Demo workspace' : role || 'No clinic role'}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* SIGN-IN & PERSONAL CREDENTIALS */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-content-copy" aria-hidden="true" />
              <h2>Personal profile &amp; security</h2>
            </div>
          </div>
          <p className="vc-note">
            This account belongs to you alone. Your name and optional veterinarian license numbers auto-fill when you print prescriptions or discharge summaries.
          </p>
          {isDemo && <p className="vc-note">
            Password reset is unavailable in the offline demo.
          </p>}

          <div className="space-y-3">
            <div className="vc-label">
              Login Email
              <span className="block rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                <span className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-content-faint" aria-hidden="true" />
                  <span className="truncate">{email || 'No email detected'}</span>
                </span>
              </span>
            </div>

            {onSaveProfile ? (
              <form onSubmit={handleSaveProfile} className="space-y-3">
                <label className="vc-label">
                  Display Name
                  <input
                    type="text"
                    maxLength={120}
                    value={form.displayName}
                    disabled={isSavingProfile}
                    onChange={e => setProfileDraft({ ...form, displayName: e.target.value })}
                    placeholder="e.g. Dr. Maria Santos, DVM"
                    className="vc-input font-semibold"
                  />
                </label>

                <div className="space-y-2 rounded-[11px] border border-line bg-canvas p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-content-heading">
                    <Stethoscope className="h-3.5 w-3.5 text-brand-text" aria-hidden="true" />
                    Veterinarian License Defaults (optional)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="vc-label">
                      PRC License #
                      <input
                        type="text"
                        maxLength={60}
                        value={form.prcLicense}
                        disabled={isSavingProfile}
                        onChange={e => setProfileDraft({ ...form, prcLicense: e.target.value })}
                        placeholder="e.g. 0012345"
                        className="vc-input"
                      />
                    </label>
                    <label className="vc-label">
                      PTR #
                      <input
                        type="text"
                        maxLength={60}
                        value={form.ptrNumber}
                        disabled={isSavingProfile}
                        onChange={e => setProfileDraft({ ...form, ptrNumber: e.target.value })}
                        placeholder="e.g. 9876543"
                        className="vc-input"
                      />
                    </label>
                    <label className="vc-label">
                      TIN
                      <input
                        type="text"
                        maxLength={60}
                        value={form.tinNumber}
                        disabled={isSavingProfile}
                        onChange={e => setProfileDraft({ ...form, tinNumber: e.target.value })}
                        placeholder="e.g. 123-456-789"
                        className="vc-input"
                      />
                    </label>
                    <label className="vc-label">
                      S2 License #
                      <input
                        type="text"
                        maxLength={60}
                        value={form.s2Number}
                        disabled={isSavingProfile}
                        onChange={e => setProfileDraft({ ...form, s2Number: e.target.value })}
                        placeholder="Optional"
                        className="vc-input"
                      />
                    </label>
                  </div>
                </div>

                {profileError && (
                  <p role="alert" className="rounded-[11px] border border-danger-stroke bg-danger-wash px-3 py-2 text-xs font-bold text-danger-text">
                    {profileError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSavingProfile || !hasProfileChanges}
                  className="vc-btn vc-btn-primary w-full"
                >
                  {isSavingProfile ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                  Save Personal Profile
                </button>
              </form>
            ) : displayName ? (
              <div className="vc-label">
                Display Name
                <span className="block truncate rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                  {displayName}
                </span>
              </div>
            ) : null}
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

        {/* PERSONAL E-SIGNATURE */}
        {onSaveSignature && onRemoveSignature && (
          <SignatureManager
            savedSignature={resolvedSignature}
            signerLabel={form.displayName || displayName || email}
            isDemo={isDemo}
            onSave={onSaveSignature}
            onRemove={onRemoveSignature}
            triggerToast={triggerToast}
          />
        )}
      </div>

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
