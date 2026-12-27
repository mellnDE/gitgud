import { useEffect, useState } from 'react';
import { ClipboardCopy, Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import { api, openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { SshEnvironmentInfo, ThemeMode } from '../../types/git';

export function SettingsModal() {
  const {
    settingsModalOpen,
    setSettingsModalOpen,
    settings,
    updateSettings,
    gitVersion,
    updateInfo,
    updatePhase,
    updateProgress,
    checkUpdates,
    installUpdate,
    pushToast,
  } = useAppStore();

  const [sshEnv, setSshEnv] = useState<SshEnvironmentInfo | null>(null);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [copyingDiag, setCopyingDiag] = useState(false);

  const loadSshAgents = async () => {
    setLoadingAgents(true);
    try {
      const info = await api.detectSshAgents();
      setSshEnv(info);
    } catch {
      // Quietly ignore if detection fails
    } finally {
      setLoadingAgents(false);
    }
  };

  useEffect(() => {
    if (!settingsModalOpen) return;
    loadSshAgents();
    const cur = settings.sshAgentSocket.trim();
    setCustomMode(Boolean(cur));
  }, [settingsModalOpen, settings.sshAgentSocket]);

  if (!settingsModalOpen) return null;

  const matchedAgentId =
    sshEnv?.agents.find(
      (a) => a.id === settings.sshAgentSocket || a.socketPath === settings.sshAgentSocket,
    )?.id ?? null;

  const selectValue =
    !settings.sshAgentSocket.trim() && !customMode
      ? 'auto'
      : matchedAgentId && !customMode
        ? matchedAgentId
        : customMode && matchedAgentId
          ? matchedAgentId
          : 'custom';

  const activeAgent = sshEnv?.agents.find((a) => a.isActive) ?? null;
  const isUpdating =
    updatePhase === 'downloading' || updatePhase === 'installing' || updatePhase === 'restarting';

  const handleCopyDiagnostics = async () => {
    setCopyingDiag(true);
    try {
      const report = await api.getDiagnostics();
      await navigator.clipboard.writeText(report);
      pushToast('success', 'Diagnostics copied to clipboard');
    } catch (err) {
      pushToast('error', `Failed to copy diagnostics: ${err}`);
    } finally {
      setCopyingDiag(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setSettingsModalOpen(false)}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Settings</h2>
          <button type="button" className="icon-btn" onClick={() => setSettingsModalOpen(false)}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
          <label className="field-label">
            Appearance Theme
            <div className="segmented" style={{ width: 'fit-content' }}>
              {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={settings.theme === t ? 'active' : ''}
                  onClick={() => updateSettings({ theme: t })}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </label>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="toggle-row" onClick={() => updateSettings({ autoFetchEnabled: !settings.autoFetchEnabled })}>
              <div>
                <div style={{ fontWeight: 540 }}>Background Auto-Fetch</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Keeps Ahead/Behind counters up to date automatically
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoFetchEnabled}
                className={`toggle-switch ${settings.autoFetchEnabled ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  updateSettings({ autoFetchEnabled: !settings.autoFetchEnabled });
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </div>

            {settings.autoFetchEnabled && (
              <label className="field-label">
                Auto-Fetch Interval (minutes)
                <input
                  type="number"
                  min={1}
                  max={120}
                  className="input"
                  style={{ width: 120 }}
                  value={settings.autoFetchIntervalMinutes}
                  onChange={(e) =>
                    updateSettings({
                      autoFetchIntervalMinutes: Math.max(1, Number(e.target.value) || 5),
                    })
                  }
                />
              </label>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label className="field-label">
              Preferred External Editor Command
              <input
                className="input mono"
                placeholder="code, cursor, zed, subl…"
                value={settings.preferredEditor}
                onChange={(e) => updateSettings({ preferredEditor: e.target.value })}
              />
            </label>
            <label className="field-label">
              Git Binary Path
              <input
                className="input mono"
                placeholder="git"
                value={settings.gitBinaryPath}
                onChange={(e) => updateSettings({ gitBinaryPath: e.target.value })}
              />
              {gitVersion && (
                <span className="muted mono" style={{ fontSize: 11 }}>
                  Detected: {gitVersion}
                </span>
              )}
            </label>
            <div
              className="toggle-row"
              onClick={() => updateSettings({ sshAcceptNewHosts: !settings.sshAcceptNewHosts })}
            >
              <div>
                <div style={{ fontWeight: 540 }}>Auto-trust new SSH host keys (accept-new)</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Fixes &ldquo;Host key verification failed&rdquo; on first SSH clone/push while still blocking changed keys
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.sshAcceptNewHosts}
                className={`toggle-switch ${settings.sshAcceptNewHosts ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  updateSettings({ sshAcceptNewHosts: !settings.sshAcceptNewHosts });
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </div>

            {/* SSH Agent Discovery */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row-between">
                <span style={{ fontSize: 12, fontWeight: 540, color: 'var(--text-secondary)' }}>
                  SSH Agent (Bitwarden, 1Password, Secretive, System)
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={loadingAgents}
                  onClick={loadSshAgents}
                  title="Re-scan SSH agents"
                >
                  <RefreshCw size={11} className={loadingAgents ? 'spin' : ''} />
                  Refresh
                </button>
              </div>
              <select
                className="input"
                aria-label="SSH Agent"
                value={selectValue}
                onChange={async (e) => {
                  const val = e.target.value;
                  if (val === 'auto') {
                    setCustomMode(false);
                    await updateSettings({ sshAgentSocket: '' });
                    loadSshAgents();
                  } else if (val === 'custom') {
                    setCustomMode(true);
                  } else {
                    setCustomMode(false);
                    await updateSettings({ sshAgentSocket: val });
                    loadSshAgents();
                  }
                }}
              >
                <option value="auto">Auto (Login Shell / Detected Agents)</option>
                {(sshEnv?.agents ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} — {a.keyCount} key{a.keyCount === 1 ? '' : 's'} ({a.status === 'ready' ? 'ready' : a.status === 'empty' ? 'empty' : 'locked'})
                  </option>
                ))}
                <option value="custom">Custom socket path…</option>
              </select>

              {selectValue === 'custom' && (
                <input
                  className="input mono"
                  placeholder="~/.bitwarden-ssh-agent.sock"
                  value={settings.sshAgentSocket}
                  onChange={(e) => updateSettings({ sshAgentSocket: e.target.value })}
                />
              )}

              {activeAgent ? (
                <div
                  style={{
                    fontSize: 11.5,
                    padding: '7px 9px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div className="row-between" style={{ gap: 8 }}>
                    <span className="truncate">
                      Active: <strong>{activeAgent.label}</strong>
                    </span>
                    <span
                      className={`badge ${
                        activeAgent.status === 'ready'
                          ? 'badge-success'
                          : activeAgent.status === 'empty'
                            ? 'badge-warning'
                            : 'badge-danger'
                      }`}
                    >
                      {activeAgent.keyCount} key{activeAgent.keyCount === 1 ? '' : 's'} ·{' '}
                      {activeAgent.status === 'locked_or_unavailable' ? 'locked' : activeAgent.status}
                    </span>
                  </div>
                  <div className="mono muted truncate" style={{ fontSize: 10.5 }}>
                    {activeAgent.socketPath}
                  </div>
                  {activeAgent.keyLabels.length > 0 && (
                    <div className="muted mono" style={{ fontSize: 10.5, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {activeAgent.keyLabels.slice(0, 4).map((k, idx) => (
                        <span key={idx} className="badge badge-neutral">
                          {k}
                        </span>
                      ))}
                      {activeAgent.keyLabels.length > 4 && (
                        <span>+{activeAgent.keyLabels.length - 4} more</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {loadingAgents ? 'Scanning SSH agents…' : 'No running SSH agent sockets detected. Using default SSH config.'}
                </div>
              )}
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 540 }}>GitGud Updates</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Current version: v{updateInfo?.currentVersion ?? '0.1.2'}
                  {updateInfo?.hasUpdate && ` · v${updateInfo.latestVersion} available`}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {updateInfo?.hasUpdate && updateInfo.canInstallInApp && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      disabled={isUpdating}
                      onClick={installUpdate}
                    >
                      <Download size={12} />
                      {isUpdating ? 'Updating…' : 'Install & Restart'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => openExternalUrl(updateInfo.releaseUrl)}
                      title="Open GitHub Release page"
                    >
                      <ExternalLink size={12} />
                      Release Page
                    </button>
                  </>
                )}
                {updateInfo?.hasUpdate && !updateInfo.canInstallInApp && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={() => openExternalUrl(updateInfo.releaseUrl)}
                  >
                    <Download size={12} />
                    Download
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={updatePhase === 'checking' || isUpdating}
                  onClick={() => checkUpdates(false)}
                >
                  <RefreshCw size={12} className={updatePhase === 'checking' ? 'spin' : ''} /> Check Now
                </button>
              </div>
            </div>

            {isUpdating && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {updatePhase === 'downloading'
                    ? updateProgress !== null
                      ? `Downloading update… ${updateProgress}%`
                      : 'Downloading update…'
                    : updatePhase === 'installing'
                      ? 'Installing update…'
                      : 'Restarting GitGud…'}
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 999,
                    background: 'var(--bg-elevated)',
                    overflow: 'hidden',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${updateProgress ?? 100}%`,
                      background: 'var(--success)',
                      transition: 'width 160ms ease',
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <div className="row-between">
              <div>
                <div style={{ fontWeight: 540 }}>Diagnostics</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Copies OS, Git, masked SSH agent status, and recent command exit codes (no keys, tokens, or repo paths)
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={copyingDiag}
                onClick={handleCopyDiagnostics}
              >
                <ClipboardCopy size={12} />
                {copyingDiag ? 'Copying…' : 'Copy Diagnostics'}
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={() => setSettingsModalOpen(false)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
