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
  const { activeRepoId, repoIdentity, refreshIdentity, pushToast } = useAppStore();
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
  const hasWarnings = (repoIdentity?.warnings.length ?? 0) > 0;
  const triggerLabel =
    transport === 'https' || transport === 'http'
      ? repoIdentity?.pushAccount
        ? `${transport.toUpperCase()} · ${repoIdentity.pushAccount}`
        : `${transport.toUpperCase()} · ${repoIdentity?.remoteHost ?? 'remote'}`
      : transport === 'ssh'
        ? `SSH · ${sshResult?.accountName ?? repoIdentity?.remoteHost ?? 'remote'}`
        : repoIdentity?.userName ?? 'Identity';

  const handleSave = async (useEmptyLocalReset = false) => {
    if (!activeRepoId) return;
    setSaving(true);
    try {
      const targetName = useEmptyLocalReset ? '' : name;
      const targetEmail = useEmptyLocalReset ? '' : email;
      const targetScope = useEmptyLocalReset ? 'local' : scope;
      const updated = await api.setRepoIdentity(activeRepoId, targetName, targetEmail, targetScope);
      useAppStore.setState({ repoIdentity: updated });
      pushToast(
        'success',
        useEmptyLocalReset
          ? 'Cleared local override (using global identity)'
          : `Saved ${targetScope} commit identity`,
      );
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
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
        <div ref={ref} className="popover-panel" style={{ width: 340 }}>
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
                            gap: 6,
                            alignItems: 'flex-start',
                          }}
                        >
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

            {/* Warnings */}
            {hasWarnings && (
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
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ flex: 1 }}
                  disabled={saving}
                  onClick={() => handleSave(false)}
                >
                  {saving ? 'Saving…' : 'Save Identity'}
                </button>
                {hasLocalOverride && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={saving}
                    onClick={() => handleSave(true)}
                  >
                    Use Global
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
