import React, { useState } from 'react';
import type { HomeProfile } from '../hooks/useHomeProfile';

interface Props {
  userEmail: string;
  homes: HomeProfile[];
  activeHome: HomeProfile | null;
  onSelectHome: (homeId: string) => void;
  onCreateHome: (name: string) => Promise<HomeProfile>;
  onInviteMember: (
    homeId: string,
    inviteEmail: string,
  ) => Promise<{
    success: boolean;
    status?: 'pending';
    userInSystem: boolean;
    members: string[];
    pendingInvites?: string[];
  }>;
  onCancelInvite: (homeId: string, inviteEmail: string) => Promise<void>;
  onDeleteHome: (homeId: string) => Promise<void>;
  onLeaveHome: (homeId: string) => Promise<void>;
  onClose: () => void;
}

const MAX_HOMES_PER_USER = 3;
const MAX_MEMBERS_PER_HOME = 4;

export function HomeManagerModal({
  userEmail,
  homes,
  activeHome,
  onSelectHome,
  onCreateHome,
  onInviteMember,
  onCancelInvite,
  onDeleteHome,
  onLeaveHome,
  onClose,
}: Props) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [newHomeName, setNewHomeName] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(homes.length === 0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmLeaveId, setConfirmLeaveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const canCreateMoreHomes = homes.length < MAX_HOMES_PER_USER;
  const isOwner = activeHome ? activeHome.createdBy === userEmail : false;
  const memberCount = activeHome?.members?.length || 0;
  const pendingList = activeHome?.pendingInvites || [];
  const canInviteMore = memberCount + pendingList.length < MAX_MEMBERS_PER_HOME;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHomeName.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const created = await onCreateHome(newHomeName.trim());
      setNewHomeName('');
      setShowCreateForm(false);
      setMessage(`Created "${created.name}"!`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create home');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeHome || !inviteEmail.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await onInviteMember(activeHome.homeId, inviteEmail.trim());
      setInviteEmail('');
      setMessage(
        res.userInSystem
          ? 'Invitation email sent! They can accept or decline when they open Plants Tracker.'
          : 'Invitation email sent! They can create an account and accept or decline the invite.',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to invite member');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvite = async (targetEmail: string) => {
    if (!activeHome) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onCancelInvite(activeHome.homeId, targetEmail);
      setMessage(`Cancelled invitation for ${targetEmail}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to cancel invitation');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (homeId: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onDeleteHome(homeId);
      setConfirmDeleteId(null);
      setMessage('Home deleted.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete home');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async (homeId: string, homeName: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onLeaveHome(homeId);
      setConfirmLeaveId(null);
      setMessage(`You left "${homeName}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to leave home');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card home-modal-card" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-emoji">🏡</span>
          <div>
            <div className="modal-title">Home &amp; Family Settings</div>
            <div className="modal-subtitle">Signed in as {userEmail}</div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {error && (
            <div className="auth-alert auth-alert-error" role="alert">
              <span>{error}</span>
            </div>
          )}
          {message && (
            <div className="auth-alert auth-alert-success" role="status">
              <span>{message}</span>
            </div>
          )}

          {/* Switch Active Home */}
          {homes.length > 0 && (
            <div className="field-group">
              <label className="field-label">Your Homes</label>
              <div className="home-switcher-list">
                {homes.map(h => {
                  const active = activeHome?.homeId === h.homeId;
                  return (
                    <button
                      key={h.homeId}
                      type="button"
                      className={`home-pill-btn ${active ? 'active' : ''}`}
                      onClick={() => onSelectHome(h.homeId)}
                    >
                      <span>🏡 {h.name}</span>
                      <span className="home-pill-meta">
                        {h.createdBy === userEmail ? 'Owner' : 'Member'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Home Members & Invite */}
          {activeHome && (
            <div className="home-section-box">
              <div className="home-section-header">
                <h4>👥 Members of &ldquo;{activeHome.name}&rdquo;</h4>
              </div>

              <ul className="home-member-list">
                {activeHome.members.map(m => (
                  <li key={m} className="home-member-item">
                    <span>{m}</span>
                    <span className="home-role-tag">
                      {m === activeHome.createdBy ? '👑 Creator' : '🌿 Family'}
                    </span>
                  </li>
                ))}
                {pendingList.map(pendingEmail => (
                  <li key={`pending-${pendingEmail}`} className="home-member-item home-member-pending">
                    <span>{pendingEmail}</span>
                    <div className="home-pending-actions">
                      <span className="home-pending-tag">⏳ Pending</span>
                      <button
                        type="button"
                        className="home-cancel-invite-btn"
                        disabled={busy}
                        onClick={() => handleCancelInvite(pendingEmail)}
                        title="Cancel pending invitation"
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              {canInviteMore ? (
                <form onSubmit={handleInvite} className="home-inline-form">
                  <input
                    type="email"
                    className="auth-input"
                    placeholder="Family member's email address..."
                    value={inviteEmail}
                    onChange={e => setInviteEmail(e.target.value)}
                    required
                  />
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={busy || !inviteEmail.trim()}
                  >
                    {busy ? 'Sending...' : '✉️ Invite'}
                  </button>
                </form>
              ) : (
                <p className="home-limit-note">
                  You have reached the maximum number of members for this home and cannot add any more.
                </p>
              )}

              {/* Owner-only Delete Home / Member-only Leave Home */}
              {isOwner ? (
                <div className="home-danger-zone">
                  {confirmDeleteId === activeHome.homeId ? (
                    <div className="home-delete-confirm">
                      <span>
                        Delete <strong>{activeHome.name}</strong> for all {memberCount} member(s)?
                      </span>
                      <div className="home-delete-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => handleDelete(activeHome.homeId)}
                          disabled={busy}
                        >
                          {busy ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="home-delete-trigger"
                      onClick={() => setConfirmDeleteId(activeHome.homeId)}
                    >
                      🗑️ Delete &ldquo;{activeHome.name}&rdquo;
                    </button>
                  )}
                </div>
              ) : (
                <div className="home-danger-zone">
                  {confirmLeaveId === activeHome.homeId ? (
                    <div className="home-delete-confirm">
                      <span>
                        Leave <strong>{activeHome.name}</strong>? You will no longer see this household unless re-invited.
                      </span>
                      <div className="home-delete-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setConfirmLeaveId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => handleLeave(activeHome.homeId, activeHome.name)}
                          disabled={busy}
                        >
                          {busy ? 'Leaving...' : 'Confirm Leave'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="home-delete-trigger"
                      onClick={() => setConfirmLeaveId(activeHome.homeId)}
                    >
                      🚪 Leave &ldquo;{activeHome.name}&rdquo;
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Create Another Home (up to 3) */}
          <div className="home-create-section">
            {canCreateMoreHomes ? (
              showCreateForm ? (
                <form onSubmit={handleCreate} className="home-inline-form">
                  <input
                    type="text"
                    className="auth-input"
                    placeholder="e.g. Kharkar Home, Parents' Garden..."
                    value={newHomeName}
                    onChange={e => setNewHomeName(e.target.value)}
                    maxLength={60}
                    required
                  />
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={busy || !newHomeName.trim()}
                  >
                    {busy ? 'Creating...' : '✓ Create'}
                  </button>
                  {homes.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setShowCreateForm(false)}
                    >
                      Cancel
                    </button>
                  )}
                </form>
              ) : (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%' }}
                  onClick={() => setShowCreateForm(true)}
                >
                  ➕ Add Another Home
                </button>
              )
            ) : (
              <p className="home-limit-note">
                You have reached the maximum number of homes and cannot add any more.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
