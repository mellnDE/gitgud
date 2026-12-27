import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { SshTestResult } from '../../types/git';

export function IdentityPopover() {
  const { activeRepoId, repoIdentity, settings, updateSettings, refreshIdentity, pushToast } =
    useAppStore();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [scope, setScope] = useState<'local' | 'global'>('local');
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
    setScope('local');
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
  }, [open, repoIdentity]);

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
      const targetScope = override ? override.scope : useEmptyLocalReset ? 'local' : scope;
      const updated = await api.setRepoIdentity(activeRepoId, targetName, targetEmail, targetScope);
      useAppStore.setState({ repoIdentity: updated });
      setName(updated.userName ?? '');
      setEmail(updated.userEmail ?? '');
      pushToast(
        'success',
        override?.msg ??
          (useEmptyLocalReset
            ? 'Cleared local override (using global identity)'
            : `Saved ${targetScope} commit identity`),
      );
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
      scope: 'local',
      msg: host
        ? `Saved local identity & bound profile to ${host}`
        : `Saved local identity & profile "${label}"`,
    });
    await updateSettings({ identityProfiles: nextProfiles });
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
        msg: `Applied ${sshResult.accountName} commit identity (click Save & Bind to remember for ${sshResult.host})`,
      });
    } else {
      pushToast('info', `Prefilled name "${nextName}" — enter your ${sshResult.host} email and click Save`);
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

  const matchedProfile =
    repoIdentity?.matchedProfileMismatch && repoIdentity.matchedProfileId
      ? settings.identityProfiles.find((p) => p.id === repoIdentity.matchedProfileId)
      : undefined;

  return (
    <div className="popover-anchor">
      <button
        type="button"
        className={`btn btn-sm ${open ? 'btn-primary' : ''}`}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) refreshIdentity(activeRepoId);
        }}
        title="Inspect Push & Commit Account"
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
        <div ref={ref} className="popover-panel" style={{ width: 356 }}>
          <div className="popover-header">
            <span className="row" style={{ gap: 6 }}>
              <ShieldCheck size={13} />
              Push &amp; Commit Identity
            </span>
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

          <div className="popover-body" style={{ gap: 12 }}>
            {/* Push Account (Remote Transport) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="sidebar-section-label" style={{ padding: 0 }}>
                <span>Push Account (Remote)</span>
                {repoIdentity?.remoteName && (
                  <span className="mono">{repoIdentity.remoteName}</span>
                )}
              </div>

              {repoIdentity?.pushUrl ? (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div className="row-between">
                    <span className="badge badge-accent">{transport.toUpperCase()}</span>
                    {repoIdentity.credentialHelper && (
                      <span className="muted mono" style={{ fontSize: 10.5 }}>
                        helper: {repoIdentity.credentialHelper}
                      </span>
                    )}
                    {repoIdentity.sshIdentityFile && (
                      <span className="muted mono truncate" style={{ fontSize: 10.5, maxWidth: 180 }}>
                        {repoIdentity.sshIdentityFile}
                      </span>
                    )}
                  </div>
                  <div className="mono muted truncate" style={{ fontSize: 11 }} title={repoIdentity.pushUrl}>
                    {repoIdentity.pushUrl}
                  </div>
                  {(transport === 'https' || transport === 'http') && (
                    <div style={{ fontSize: 12 }}>
                      Authenticated user:{' '}
                      <strong>{repoIdentity.pushAccount ?? 'Not cached (helper prompts on push)'}</strong>
                    </div>
                  )}
                  {transport === 'ssh' && (
                    <div className="col" style={{ gap: 6 }}>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        Agent:{' '}
                        <strong style={{ color: 'var(--text-primary)' }}>
                          {repoIdentity.sshAgentName ?? 'None detected'}
                        </strong>
                        {repoIdentity.sshAgentKeyCount !== null && (
                          <span>
                            {' '}
                            ({repoIdentity.sshAgentKeyCount} key{repoIdentity.sshAgentKeyCount === 1 ? '' : 's'})
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={testingSsh}
                        onClick={handleTestSsh}
                      >
                        <KeyRound size={11} />
                        {testingSsh ? 'Testing SSH…' : 'Verify SSH Account'}
                      </button>
                      {sshResult && (
                        <div
                          style={{
                            fontSize: 11.5,
                            padding: '6px 8px',
                            borderRadius: 'var(--radius-xs)',
                            background: sshResult.authenticated ? 'var(--success-soft)' : 'var(--danger-soft)',
                            color: sshResult.authenticated ? 'var(--success-text)' : 'var(--danger-text)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                            {sshResult.authenticated ? (
                              <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                            ) : (
                              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                            )}
                            <span style={{ wordBreak: 'break-word' }}>
                              {sshResult.authenticated && sshResult.accountName
                                ? `Authenticated as ${sshResult.accountName}`
                                : sshResult.message}
                              {sshResult.authenticated && sshResult.agentUsed && (
                                <span style={{ opacity: 0.85 }}> · via {sshResult.agentUsed}</span>
                              )}
                            </span>
                          </div>
                          {sshResult.authenticated && sshResult.accountName && (
                            <button
                              type="button"
                              className="btn btn-sm btn-success"
                              style={{ alignSelf: 'flex-start', height: 24, fontSize: 11 }}
                              disabled={saving}
                              onClick={handleUseSshForCommits}
                            >
                              Use {sshResult.accountName} for Commits
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 12 }}>
                  No remote configured for this repository.
                </div>
              )}
            </div>

            {/* Host-Profile Mismatch Banner */}
            {matchedProfile && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--warning-soft)',
                  color: 'var(--warning-text)',
                  fontSize: 11.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>
                  Host <strong className="mono">{repoIdentity?.remoteHost}</strong> matches profile{' '}
                  <strong>{matchedProfile.label}</strong>
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ height: 24, fontSize: 11, flexShrink: 0 }}
                  disabled={saving}
                  onClick={() =>
                    handleSave(false, {
                      name: matchedProfile.userName,
                      email: matchedProfile.userEmail,
                      scope: 'local',
                      msg: `Switched commit author to ${matchedProfile.label}`,
                    })
                  }
                >
                  Switch Now
                </button>
              </div>
            )}

            {/* Warnings */}
            {(repoIdentity?.warnings.length ?? 0) > 0 && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--warning-soft)',
                  color: 'var(--warning-text)',
                  fontSize: 11.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                {repoIdentity?.warnings.map((w, i) => (
                  <div key={i} className="row" style={{ alignItems: 'flex-start', gap: 6 }}>
                    <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Commit Author */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
              <div className="sidebar-section-label" style={{ padding: 0 }}>
                <span>Commit Author</span>
                <span className="badge badge-neutral">
                  {repoIdentity?.userEmailScope ?? 'unset'}
                </span>
              </div>

              {settings.identityProfiles.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {settings.identityProfiles.map((p) => {
                    const active =
                      repoIdentity?.userEmail?.toLowerCase() === p.userEmail.toLowerCase();
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                        disabled={saving}
                        title={`${p.userName} <${p.userEmail}>`}
                        onClick={() =>
                          handleSave(false, {
                            name: p.userName,
                            email: p.userEmail,
                            scope: 'local',
                            msg: `Switched commit author to ${p.label}`,
                          })
                        }
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  {hasLocalOverride && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                      disabled={saving}
                      onClick={() => handleSave(true)}
                    >
                      Global
                    </button>
                  )}
                </div>
              )}

              <label className="field-label">
                Name
                <input
                  className="input"
                  style={{ height: 29 }}
                  placeholder="Your Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="field-label">
                Email (links commits on GitHub)
                <input
                  className="input mono"
                  style={{ height: 29 }}
                  placeholder="you@users.noreply.github.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1, justifyContent: 'center' }}
                  className={scope === 'local' ? 'active' : ''}
                  onClick={() => setScope('local')}
                >
                  This Repo (local)
                </button>
                <button
                  type="button"
                  style={{ flex: 1, justifyContent: 'center' }}
                  className={scope === 'global' ? 'active' : ''}
                  onClick={() => setScope('global')}
                >
                  Global
                </button>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ flex: 1 }}
                  disabled={saving}
                  onClick={() => handleSave(false)}
                >
                  {saving ? 'Saving…' : 'Save Identity'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={saving || !name.trim() || !email.trim()}
                  onClick={handleSaveAndBindProfile}
                  title={
                    repoIdentity?.remoteHost
                      ? `Save locally and auto-use for ${repoIdentity.remoteHost}`
                      : 'Save locally and add to quick-switch profiles'
                  }
                >
                  {repoIdentity?.remoteHost ? `Bind to ${repoIdentity.remoteHost}` : 'Save as Profile'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
