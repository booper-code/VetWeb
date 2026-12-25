"use client";

import { useState } from 'react';
import { AlertTriangle, KeyRound, Loader2, Mail } from 'lucide-react';
import { initializeFirebase } from '@/lib/firebase';
import { SignatureManager } from '@/components/SignatureManager';
import type { ClinicRole } from '@/types';

export const AccountSettingsView = ({
  role,
  email,
  displayName,
  isDemo,
  savedSignature = null,
  onSaveSignature,
  onRemoveSignature,
  triggerToast
}: {
  role: ClinicRole | null;
  email: string;
  displayName: string;
  isDemo: boolean;
  savedSignature?: string | null;
  onSaveSignature?: (dataUrl: string) => Promise<void>;
  onRemoveSignature?: () => Promise<void>;
  triggerToast: (msg: string) => void;
}) => {
  const [isSendingReset, setIsSendingReset] = useState(false);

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
          <p>Manage your personal sign-in, security, and e-signature. Clinic profile and backups live in Clinic setup.</p>
        </div>
        <div className="vc-lead-action flex flex-wrap gap-2">
          <span className="vc-badge vc-badge-teal">{isDemo ? 'Demo workspace' : role || 'No clinic role'}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* SIGN-IN */}
        <section className="vc-card vc-section">
          <div className="vc-section-head">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-content-copy" aria-hidden="true" />
              <h2>Sign-in &amp; security</h2>
            </div>
          </div>
          <p className="vc-note">
            This account belongs to you alone. Clinic access is tied to your login, and your role can differ between clinics.
          </p>
          {isDemo && <p className="vc-note">
            Password reset is unavailable in the offline demo.
          </p>}

          <div className="space-y-2">
            <div className="vc-label">
              Login Email
              <span className="block rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                <span className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-content-faint" aria-hidden="true" />
                  <span className="truncate">{email || 'No email detected'}</span>
                </span>
              </span>
            </div>

            {displayName && (
              <div className="vc-label">
                Display Name
                <span className="block truncate rounded-[9px] border border-line bg-canvas px-3 py-2.5 text-xs font-bold text-content-hint">
                  {displayName}
                </span>
              </div>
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

        {/* PERSONAL E-SIGNATURE */}
        {onSaveSignature && onRemoveSignature && (
          <SignatureManager
            savedSignature={savedSignature}
            signerLabel={displayName || email}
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
