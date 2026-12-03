"use client";

import { useEffect, useState } from 'react';
import { Copy, Loader2, MailPlus, RefreshCw, Shield, Trash2, UserRound, X } from 'lucide-react';
import type { ClinicInvitation, ClinicMember, ClinicRole, ClinicSessionUser } from '@/types';
import {
  createClinicInvitation,
  listClinicInvitations,
  listClinicMembers,
  removeClinicMember,
  revokeClinicInvitation
} from '@/lib/clinics';

export const ClinicTeamView = ({
  clinicId,
  clinicName,
  user,
  role,
  triggerToast
}: {
  clinicId: string;
  clinicName: string;
  user: ClinicSessionUser;
  role: ClinicRole;
  triggerToast: (message: string) => void;
}) => {
  const [members, setMembers] = useState<ClinicMember[]>([]);
  const [invitations, setInvitations] = useState<ClinicInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [newInviteUrl, setNewInviteUrl] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    const [nextMembers, nextInvitations] = await Promise.all([
      listClinicMembers(clinicId),
      listClinicInvitations(clinicId)
    ]);
    setMembers(nextMembers);
    setInvitations(nextInvitations);
  };

  useEffect(() => {
    if (role !== 'owner') return;
    let active = true;
    Promise.all([listClinicMembers(clinicId), listClinicInvitations(clinicId)])
      .then(([nextMembers, nextInvitations]) => {
        if (active) {
          setMembers(nextMembers);
          setInvitations(nextInvitations);
          setError('');
        }
      })
      .catch(loadError => {
        console.error('[Clinic team] Failed to load team:', loadError);
        if (active) setError('Could not load the team. Clinic membership rules may not be published yet.');
      })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [clinicId, role]);

  const handleCreateInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsWorking(true);
    setError('');
    setNewInviteUrl('');
    try {
      const invitation = await createClinicInvitation({
        clinicId,
        clinicName,
        email: inviteEmail,
        user
      });
      const url = new URL(window.location.href);
      url.search = '';
      url.searchParams.set('inviteClinic', clinicId);
      url.searchParams.set('invite', invitation.id);
      setNewInviteUrl(url.toString());
      setInviteEmail('');
      await refresh();
      triggerToast('Invitation created. Copy the link and send it to the invitee.');
    } catch (createError) {
      console.error('[Clinic team] Failed to create invitation:', createError);
      setError(createError instanceof Error ? createError.message : 'Could not create the invitation.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      triggerToast('Invite link copied.');
    } catch {
      setNewInviteUrl(url);
      triggerToast('Select and copy the invite link from the field.');
    }
  };

  const invitationUrl = (invitationId: string) => {
    const url = new URL('/', window.location.origin);
    url.searchParams.set('inviteClinic', clinicId);
    url.searchParams.set('invite', invitationId);
    return url.toString();
  };

  const handleRevoke = async (invitation: ClinicInvitation) => {
    if (!window.confirm(`Revoke the pending invite for ${invitation.email}?`)) return;
    setIsWorking(true);
    try {
      await revokeClinicInvitation(clinicId, invitation.id);
      setInvitations(previous => previous.filter(item => item.id !== invitation.id));
      if (newInviteUrl.includes(invitation.id)) setNewInviteUrl('');
      triggerToast('Invitation revoked.');
    } catch (revokeError) {
      console.error('[Clinic team] Failed to revoke invitation:', revokeError);
      setError(revokeError instanceof Error ? revokeError.message : 'Could not revoke the invitation.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleRemoveMember = async (member: ClinicMember) => {
    if (!window.confirm(`Remove ${member.email || member.displayName} from ${clinicName}? They lose access immediately.`)) return;

    setIsWorking(true);
    setError('');
    try {
      await removeClinicMember(clinicId, member.uid);
      setMembers(previous => previous.filter(item => item.uid !== member.uid));
      triggerToast('Member removed from the clinic.');
    } catch (removeError) {
      console.error('[Clinic team] Failed to remove member:', removeError);
      setError(removeError instanceof Error ? removeError.message : 'Could not remove this member.');
    } finally {
      setIsWorking(false);
    }
  };

  if (role !== 'owner') {
    return (
      <section className="vc-card">
        <p className="vc-note">Only this clinic’s owner can manage invitations.</p>
      </section>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="vc-page-heading">
        <div>
          <p className="vc-kicker">Administration / access</p>
          <h1>Team &amp; invitations</h1>
          <p>Manage who can access {clinicName}.</p>
        </div>
        <div className="vc-lead-action flex flex-wrap gap-2">
          <span className="vc-badge vc-badge-teal">{members.length} members</span>
          <span className="vc-badge vc-badge-amber">{invitations.length} pending</span>
        </div>
      </div>

      {error && <div role="alert" className="rounded-[11px] border border-danger-stroke bg-danger-wash px-4 py-3 text-sm text-danger-text-deep">{error}</div>}

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div className="flex items-center gap-2">
            <MailPlus className="h-5 w-5 text-brand-text-strong" aria-hidden="true" />
            <h2>Invite someone</h2>
          </div>
        </div>
        <p className="vc-note">
          Create a 7-day Member invite, then copy and send it yourself. Members have full clinic access except for managing invitations and removing members.
        </p>
        <form onSubmit={handleCreateInvite} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <label className="vc-label min-w-0">
            Invitee email
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={event => setInviteEmail(event.target.value)}
              placeholder="person@example.com"
              className="vc-input"
            />
          </label>
          <button
            type="submit"
            disabled={isWorking || !inviteEmail.trim()}
            className="vc-btn vc-btn-primary self-end"
          >
            {isWorking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <MailPlus className="h-4 w-4" aria-hidden="true" />}
            Create invite
          </button>
        </form>
        {newInviteUrl && (
          <div className="flex flex-col gap-2 rounded-[11px] border border-line bg-canvas p-3 sm:flex-row sm:items-center">
            <input
              aria-label="New invitation link"
              readOnly
              value={newInviteUrl}
              onFocus={event => event.currentTarget.select()}
              className="vc-input min-w-0 flex-1 font-mono text-xs"
            />
            <button type="button" onClick={() => handleCopy(newInviteUrl)} className="vc-btn">
              <Copy className="h-4 w-4" aria-hidden="true" /> Copy link
            </button>
          </div>
        )}
      </section>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div className="flex items-center gap-2">
            <UserRound className="h-5 w-5 text-brand-text-strong" aria-hidden="true" />
            <h2>Clinic members</h2>
          </div>
          <button
            type="button"
            onClick={() => { setIsLoading(true); refresh().catch(() => setError('Could not refresh clinic members.')).finally(() => setIsLoading(false)); }}
            className="vc-btn vc-btn-sm"
            aria-label="Refresh clinic team"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-brand-text-strong" aria-hidden="true" /></div>
        ) : members.length ? (
          <div className="vc-clean-list">
            {members.map(member => (
              <div key={member.uid} className="vc-clean-row">
                <div className="vc-clean-item min-w-0">
                  <strong className="break-words">
                    {member.displayName || member.email || member.uid}
                    {member.uid === user.uid && (
                      <span className="vc-badge ml-2">You</span>
                    )}
                  </strong>
                  <p className="break-all">{member.email}</p>
                </div>

                {member.uid === user.uid || member.role === 'owner' ? (
                  <span className="vc-badge vc-badge-teal shrink-0">
                    <Shield className="h-3 w-3" aria-hidden="true" /> {member.role}
                  </span>
                ) : (
                  <div className="vc-clean-actions">
                    <span className="vc-badge">Member</span>
                    <button
                      type="button"
                      disabled={isWorking}
                      onClick={() => handleRemoveMember(member)}
                      className="vc-btn vc-btn-sm vc-btn-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="vc-empty">No members loaded yet.</p>
        )}
      </section>

      <section className="vc-card vc-section">
        <div className="vc-section-head">
          <div className="flex items-center gap-2">
            <MailPlus className="h-5 w-5 text-brand-text-strong" aria-hidden="true" />
            <h2>Pending invitations</h2>
          </div>
        </div>
        {invitations.length ? (
          <ul className="vc-clean-list">
            {invitations.map(invitation => (
              <li key={invitation.id} className="vc-clean-row">
                <div className="vc-clean-item min-w-0">
                  <strong className="break-all">{invitation.email}</strong>
                  <p className="capitalize">
                    {invitation.role === 'viewer' ? 'Legacy Viewer · Reissue required' : 'Member access'} · {invitation.expiresAt?.toMillis
                      ? `expires ${new Date(invitation.expiresAt.toMillis()).toLocaleDateString()}`
                      : 'expiry unavailable'}
                  </p>
                </div>
                <div className="vc-clean-actions">
                  {invitation.role === 'viewer' && <span className="vc-badge vc-badge-amber">Reissue required</span>}
                  {invitation.role !== 'viewer' && <button type="button" onClick={() => handleCopy(invitationUrl(invitation.id))} className="vc-btn vc-btn-sm">
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy link
                  </button>}
                  <button type="button" disabled={isWorking} onClick={() => handleRevoke(invitation)} className="vc-btn vc-btn-sm vc-btn-danger">
                    <X className="h-3.5 w-3.5" aria-hidden="true" /> Revoke
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vc-empty">No pending invitations.</p>
        )}
      </section>
    </div>
  );
};
