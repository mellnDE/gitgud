import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Settings,
  UserCheck,
} from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { SshTestResult } from '../../types/git';

export function IdentityPopover() {
  const {
    activeRepoId,
    repoIdentity,
    settings,
    updateSettings,
    refreshIdentity,
    openSettingsModal,
    pushToast,
  } = useAppStore();
  const [open, setOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [applyGlobal, setApplyGlobal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingSsh, setTestingSsh] = useState(false);
  const [sshResult, setSshResult] = useState<SshTestResult | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSshResult(null);
  }, [activeRepoId]);

  useEffect(() => {
    if (!open) return;
    setName(repoIdentity?.userName ?? '');
    setEmail(repoIdentity?.userEmail ?? '');
    setApplyGlobal(false);
    setEditorOpen(settings.identityProfiles.length === 0);
    const onDocClick = (e: MouseEvent) => {
      const anchor = ref.current?.closest('.popover-anchor');
      if (anchor && anchor.contains(e.target as Node)) return;
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, repoIdentity, settings.identityProfiles.length]);

  if (!activeRepoId) return null;

  const transport = repoIdentity?.transport ?? 'none';
  const hasWarnings =
    (repoIdentity?.warnings.length ?? 0) > 0 || Boolean(repoIdentity?.matchedProfileMismatch);
  const triggerLabel =
    transport === 'https' || transport === 'http'
      ? repoIdentity?.pushAccount
        ? `${transport.toUpperCase()} · ${repoIdentity.pushAccount}`
        : `${transport.toUpperCase()} · ${repoIdentity?.remoteHost ?? 'remote'}`
      : transport === 'ssh'
        ? `SSH · ${sshResult?.accountName ?? repoIdentity?.remoteHost ?? 'remote'}`
        : repoIdentity?.userName ?? 'Identity';

  const handleSave = async (
    useEmptyLocalReset = false,
    override?: { name: string; email: string; scope: 'local' | 'global'; msg?: string },
  ) => {
    if (!activeRepoId) return;
    setSaving(true);
    try {
      const targetName = override ? override.name : useEmptyLocalReset ? '' : name;
      const targetEmail = override ? override.email : useEmptyLocalReset ? '' : email;
      const targetScope = override
        ? override.scope
        : useEmptyLocalReset
          ? 'local'
          : applyGlobal
            ? 'global'
            : 'local';
      const updated = await api.setRepoIdentity(activeRepoId, targetName, targetEmail, targetScope);
      useAppStore.setState({ repoIdentity: updated });
      setName(updated.userName ?? '');
      setEmail(updated.userEmail ?? '');
      pushToast(
        'success',
        override?.msg ??
          (useEmptyLocalReset
            ? 'Reset to global commit author'
            : targetScope === 'global'
              ? 'Saved global commit author'
              : 'Saved commit author for this repo'),
      );
      if (!override && !useEmptyLocalReset) {
        setEditorOpen(false);
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndBindProfile = async () => {
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || !trimmedEmail) {
      pushToast('error', 'Enter both name and email before saving a profile');
      return;
    }
    const host = repoIdentity?.remoteHost?.trim().toLowerCase();
    const existing = settings.identityProfiles.find(
      (p) => p.userEmail.toLowerCase() === trimmedEmail.toLowerCase(),
    );
    const label = host
      ? host === 'github.com'
        ? `GitHub (${trimmedName})`
        : `${host} (${trimmedName})`
      : trimmedName;
    const nextProfiles = existing
      ? settings.identityProfiles.map((p) => {
          if (p.id !== existing.id) return p;
          const hosts =
            host && !p.matchHosts.some((h) => h.toLowerCase() === host)
              ? [...p.matchHosts, host]
              : p.matchHosts;
          return { ...p, userName: trimmedName, userEmail: trimmedEmail, matchHosts: hosts };
        })
      : [
          ...settings.identityProfiles,
          {
            id: `prof-${Date.now()}`,
            label,
            userName: trimmedName,
            userEmail: trimmedEmail,
            matchHosts: host ? [host] : [],
          },
        ];

    await handleSave(false, {
      name: trimmedName,
      email: trimmedEmail,
      scope: applyGlobal ? 'global' : 'local',
      msg: host
        ? `Saved profile & bound to ${host}`
        : `Saved profile "${label}"`,
    });
    await updateSettings({ identityProfiles: nextProfiles });
    setEditorOpen(false);
  };

  const handleUseSshForCommits = async () => {
    if (!sshResult?.accountName) return;
    const nextName = sshResult.suggestedName ?? sshResult.accountName;
    const nextEmail = sshResult.suggestedEmail ?? email.trim();
    setName(nextName);
    if (sshResult.suggestedEmail) {
      setEmail(sshResult.suggestedEmail);
      await handleSave(false, {
        name: nextName,
        email: nextEmail,
        scope: 'local',
        msg: `Applied ${sshResult.accountName} for commits in this repo`,
      });
    } else {
      setEditorOpen(true);
      pushToast(
        'info',
        `Prefilled "${nextName}" — enter your ${sshResult.host} email and click Apply`,
      );
    }
  };

  const handleTestSsh = async () => {
    const target = repoIdentity?.pushUrl || repoIdentity?.remoteHost;
    if (!target) return;
    setTestingSsh(true);
    try {
      const res = await api.testSshConnection(target);
      setSshResult(res);
      pushToast(
        res.authenticated ? 'success' : 'error',
        res.authenticated
          ? res.accountName
            ? `SSH authenticated as ${res.accountName}`
            : 'SSH authentication succeeded'
          : res.message,
      );
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setTestingSsh(false);
    }
  };

  const hasLocalOverride =
    repoIdentity?.userNameScope === 'local' || repoIdentity?.userEmailScope === 'local';
  const scopeLabel =
    repoIdentity?.userEmailScope === 'local'
      ? 'Repo'
      : repoIdentity?.userEmailScope === 'global'
        ? 'Global'
        : 'Unset';
  const remoteHostLower = repoIdentity?.remoteHost?.trim().toLowerCase() ?? '';
  const sshEmailAlreadyMatches =
    Boolean(sshResult?.suggestedEmail) &&
    repoIdentity?.userEmail?.toLowerCase() === sshResult?.suggestedEmail?.toLowerCase();

  return (
    <div className="popover-anchor">
      <button
        type="button"
        className={`btn btn-sm ${open ? 'btn-primary' : ''}`}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) refreshIdentity(activeRepoId);
        }}
        title="Inspect Push & Commit Identity"
      >
        {transport === 'ssh' ? <KeyRound size={12} /> : <UserCheck size={12} />}
        <span className="truncate" style={{ maxWidth: 155 }}>
          {triggerLabel}
        </span>
        {hasWarnings && (
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: open ? '#fff' : 'var(--warning)',
              flexShrink: 0,
            }}
          />
        )}
      </button>

      {open && (
        <div ref={ref} className="popover-panel" style={{ width: 320 }}>
          <div className="popover-header">
            <span>Identity</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              title="Refresh identity"
              onClick={() => refreshIdentity(activeRepoId)}
            >
              <RefreshCw size={11} />
            </button>
          </div>

          <div className="popover-body" style={{ padding: 10, gap: 10 }}>
            {/* Compact Remote Push Card */}
            {repoIdentity?.pushUrl ? (
              <div
                style={{
                  padding: '8px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
                title={repoIdentity.pushUrl}
              >
                <div className="row-between" style={{ gap: 6 }}>
                  <div className="row" style={{ gap: 6, minWidth: 0 }}>
                    <span className="badge badge-accent">{transport.toUpperCase()}</span>
                    <strong className="truncate" style={{ fontSize: 12 }}>
                      {repoIdentity.remoteHost ?? repoIdentity.remoteName ?? 'remote'}
                    </strong>
                  </div>
                  {transport === 'ssh' ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 22, fontSize: 11, padding: '0 7px' }}
                      disabled={testingSsh}
                      onClick={handleTestSsh}
                    >
                      {testingSsh ? 'Verifying…' : 'Verify'}
                    </button>
                  ) : (
                    <span className="muted truncate" style={{ fontSize: 11 }}>
                      {repoIdentity.pushAccount ?? 'Prompt on push'}
                    </span>
                  )}
                </div>

                <div className="muted truncate" style={{ fontSize: 11 }}>
                  {repoIdentity.remoteName ?? 'origin'}
                  {transport === 'ssh' && repoIdentity.sshAgentName
                    ? ` · ${repoIdentity.sshAgentName}`
                    : ''}
                  {(transport === 'https' || transport === 'http') && repoIdentity.credentialHelper
                    ? ` · ${repoIdentity.credentialHelper}`
                    : ''}
                </div>

                {sshResult && (
                  <div
                    className="row-between"
                    style={{
                      fontSize: 11,
                      padding: '5px 7px',
                      borderRadius: 'var(--radius-xs)',
                      background: sshResult.authenticated
                        ? 'var(--success-soft)'
                        : 'var(--danger-soft)',
                      color: sshResult.authenticated
                        ? 'var(--success-text)'
                        : 'var(--danger-text)',
                      gap: 6,
                    }}
                  >
                    <span className="row truncate" style={{ gap: 5, minWidth: 0 }}>
                      {sshResult.authenticated ? (
                        <CheckCircle2 size={12} style={{ flexShrink: 0 }} />
                      ) : (
                        <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                      )}
                      <span className="truncate">
                        {sshResult.authenticated && sshResult.accountName
                          ? sshResult.accountName
                          : sshResult.message}
                      </span>
                    </span>
                    {sshResult.authenticated &&
                      sshResult.accountName &&
                      !sshEmailAlreadyMatches && (
                        <button
                          type="button"
                          className="btn btn-sm btn-success"
                          style={{ height: 20, fontSize: 10.5, padding: '0 6px', flexShrink: 0 }}
                          disabled={saving}
                          onClick={handleUseSshForCommits}
                        >
                          Use for commits
                        </button>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 11.5 }}>
                No remote configured.
              </div>
            )}

            {/* Minimalist Commit Author Section */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row-between">
                <span className="sidebar-section-label" style={{ padding: 0 }}>
                  Commit Author
                </span>
                <span className="muted" style={{ fontSize: 10.5 }}>
                  {scopeLabel}
                </span>
              </div>

              <div
                className="row-between"
                style={{
                  fontSize: 12,
                  padding: '2px 2px',
                  gap: 6,
                }}
                title={repoIdentity?.warnings.join('\n') || 'Author written into new commits'}
              >
                <div className="truncate" style={{ minWidth: 0 }}>
                  <strong>{repoIdentity?.userName ?? 'Unset'}</strong>{' '}
                  <span className="muted mono" style={{ fontSize: 11 }}>
                    &lt;{repoIdentity?.userEmail ?? 'no email'}&gt;
                  </span>
                </div>
                {(repoIdentity?.warnings.length ?? 0) > 0 && (
                  <AlertTriangle
                    size={13}
                    style={{ color: 'var(--warning)', flexShrink: 0 }}
                  />
                )}
              </div>

              {/* Clean Radio-Style Profile List */}
              {settings.identityProfiles.length > 0 && (
                <div className="profile-list">
                  {settings.identityProfiles.map((p) => {
                    const active =
                      (repoIdentity?.userEmail ?? '').toLowerCase() ===
                        p.userEmail.trim().toLowerCase() &&
                      (repoIdentity?.userName ?? '').trim() === p.userName.trim();
                    const hostMatch =
                      remoteHostLower.length > 0 &&
                      p.matchHosts.some((h) => h.trim().toLowerCase() === remoteHostLower);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`profile-list-item ${active ? 'active' : ''}`}
                        disabled={saving}
                        onClick={() =>
                          handleSave(false, {
                            name: p.userName,
                            email: p.userEmail,
                            scope: 'local',
                            msg: `Switched commit author to ${p.label}`,
                          })
                        }
                      >
                        <span className="profile-list-radio">
                          {active && <Check size={10} strokeWidth={2.5} />}
                        </span>
                        <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <div className="row" style={{ gap: 5 }}>
                            <span className="truncate" style={{ fontSize: 12, fontWeight: 540 }}>
                              {p.label}
                            </span>
                            {hostMatch && (
                              <span className="badge badge-neutral" style={{ fontSize: 9.5, padding: '0 4px' }}>
                                Match
                              </span>
                            )}
                          </div>
                          <span className="muted mono truncate" style={{ fontSize: 10.5 }}>
                            {p.userEmail}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Subtle Footer Links */}
              <div
                className="row-between"
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: 6,
                  marginTop: 2,
                }}
              >
                <div className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="link-btn accent"
                    onClick={() => setEditorOpen((v) => !v)}
                  >
                    {editorOpen ? 'Hide editor' : 'Custom…'}
                  </button>
                  {hasLocalOverride && (
                    <button
                      type="button"
                      className="link-btn"
                      disabled={saving}
                      onClick={() => handleSave(true)}
                    >
                      Reset to global
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setOpen(false);
                    openSettingsModal('profiles');
                  }}
                >
                  <Settings size={11} />
                  Manage Profiles
                </button>
              </div>

              {/* Collapsed-by-default Inline Custom Editor */}
              {editorOpen && (
                <div
                  style={{
                    borderTop: '1px solid var(--border-subtle)',
                    paddingTop: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <input
                    className="input"
                    style={{ height: 28, fontSize: 12 }}
                    placeholder="Name"
                    aria-label="Commit author name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <input
                    className="input mono"
                    style={{ height: 28, fontSize: 12 }}
                    placeholder="you@users.noreply.github.com"
                    aria-label="Commit author email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <label
                    className="row"
                    style={{ gap: 6, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={applyGlobal}
                      onChange={(e) => setApplyGlobal(e.target.checked)}
                    />
                    Apply globally (default for all repos)
                  </label>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      style={{ flex: 1 }}
                      disabled={saving}
                      onClick={() => handleSave(false)}
                    >
                      {saving ? 'Saving…' : 'Apply'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={saving || !name.trim() || !email.trim()}
                      onClick={handleSaveAndBindProfile}
                      title={
                        repoIdentity?.remoteHost
                          ? `Save and bind profile to ${repoIdentity.remoteHost}`
                          : 'Save as quick-switch profile'
                      }
                    >
                      Save Profile
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
