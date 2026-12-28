import { useEffect, useState } from 'react';
import { ClipboardCopy, Download, ExternalLink, Minus, Pencil, Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { api, openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { IdentityProfile, SshEnvironmentInfo, ThemeMode } from '../../types/git';

export function SettingsModal() {
  const {
    settingsModalOpen,
    settingsFocusSection,
    clearSettingsFocusSection,
    setSettingsModalOpen,
    settings,
    activeRepoId,
    updateSettings,
    setUiZoom,
    adjustUiZoom,
    gitVersion,
    updateResult,
    updatingChannel,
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

  const [profLabel, setProfLabel] = useState('');
  const [profName, setProfName] = useState('');
  const [profEmail, setProfEmail] = useState('');
  const [profHosts, setProfHosts] = useState('');

  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editHosts, setEditHosts] = useState('');

  const loadSshAgents = async (probeKeys = false) => {
    setLoadingAgents(true);
    try {
      const info = await api.detectSshAgents(probeKeys);
      setSshEnv(info);
    } catch {
      // Quietly ignore if detection fails
    } finally {
      setLoadingAgents(false);
    }
  };

  useEffect(() => {
    if (!settingsModalOpen) {
      setEditingProfileId(null);
      return;
    }
    loadSshAgents(false);
    const cur = settings.sshAgentSocket.trim();
    setCustomMode(Boolean(cur));
  }, [settingsModalOpen, settings.sshAgentSocket]);

  useEffect(() => {
    if (!settingsModalOpen || settingsFocusSection !== 'profiles') return;
    window.setTimeout(() => {
      document
        .getElementById('settings-identity-profiles')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      clearSettingsFocusSection();
    }, 30);
  }, [settingsModalOpen, settingsFocusSection, clearSettingsFocusSection]);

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

  const handleAddProfile = async () => {
    const userName = profName.trim();
    const userEmail = profEmail.trim();
    if (!userName || !userEmail) {
      pushToast('error', 'Enter both name and email for the identity profile');
      return;
    }
    const label = profLabel.trim() || userName;
    const matchHosts = profHosts
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    const profile: IdentityProfile = {
      id: `prof-${Date.now()}`,
      label,
      userName,
      userEmail,
      matchHosts,
    };
    await updateSettings({ identityProfiles: [...settings.identityProfiles, profile] });
    setProfLabel('');
    setProfName('');
    setProfEmail('');
    setProfHosts('');
    pushToast('success', `Added identity profile "${label}"`);
  };

  const startEditProfile = (p: IdentityProfile) => {
    setEditingProfileId(p.id);
    setEditLabel(p.label);
    setEditName(p.userName);
    setEditEmail(p.userEmail);
    setEditHosts(p.matchHosts.join(', '));
  };

  const handleSaveEditProfile = async () => {
    if (!editingProfileId) return;
    const userName = editName.trim();
    const userEmail = editEmail.trim();
    if (!userName || !userEmail) {
      pushToast('error', 'Enter both name and email for the identity profile');
      return;
    }
    const label = editLabel.trim() || userName;
    const matchHosts = editHosts
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    const next = settings.identityProfiles.map((p) =>
      p.id === editingProfileId ? { ...p, label, userName, userEmail, matchHosts } : p,
    );
    await updateSettings({ identityProfiles: next });
    setEditingProfileId(null);
    pushToast('success', `Updated identity profile "${label}"`);
  };

  const handleDeleteProfile = async (id: string) => {
    if (editingProfileId === id) setEditingProfileId(null);
    const next = settings.identityProfiles.filter((p) => p.id !== id);
    await updateSettings({ identityProfiles: next });
    pushToast('info', 'Removed identity profile');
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
          <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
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

            <div className="field-label">
              <span>Interface Scale (⌘/Ctrl +/−/0)</span>
              <div className="row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Zoom out"
                  disabled={(settings.uiZoom || 1) <= 0.75}
                  onClick={() => adjustUiZoom(-0.1)}
                >
                  <Minus size={12} />
                </button>
                <span className="mono tabular" style={{ minWidth: 44, textAlign: 'center', fontSize: 12 }}>
                  {Math.round((settings.uiZoom || 1) * 100)}%
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Zoom in"
                  disabled={(settings.uiZoom || 1) >= 1.5}
                  onClick={() => adjustUiZoom(0.1)}
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="Reset zoom"
                  title="Reset scale to 100%"
                  disabled={Math.round((settings.uiZoom || 1) * 100) === 100}
                  onClick={() => setUiZoom(1.0)}
                >
                  <RotateCcw size={12} />
                </button>
              </div>
            </div>
          </div>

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
              <>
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

                <div
                  className="toggle-row"
                  onClick={() => updateSettings({ autoFetchSsh: !settings.autoFetchSsh })}
                >
                  <div>
                    <div style={{ fontWeight: 540 }}>Include SSH remotes in background auto-fetch</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      When off, remotes that fetch over SSH are skipped. A remote with HTTPS fetch and SSH push can still update in the background.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoFetchSsh}
                    aria-label="Include SSH remotes in background auto-fetch"
                    className={`toggle-switch ${settings.autoFetchSsh ? 'on' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSettings({ autoFetchSsh: !settings.autoFetchSsh });
                    }}
                  >
                    <span className="toggle-thumb" />
                  </button>
                </div>
              </>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label className="field-label">
              External Editor Executable
              <input
                className="input mono"
                placeholder="System default"
                value={settings.preferredEditor}
                onChange={(e) => updateSettings({ preferredEditor: e.target.value })}
              />
            </label>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="muted">Enter a program name or full executable path. Leave empty for the system default.</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!activeRepoId || !settings.preferredEditor.trim()}
                onClick={() => {
                  if (!activeRepoId) return;
                  void api.openInEditor(activeRepoId).catch((error) => pushToast('error', String(error)));
                }}
              >
                Test editor with current repository
              </button>
            </div>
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
                  onClick={() => loadSshAgents(true)}
                  title="Query loaded keys from SSH agents (may prompt vault unlock)"
                >
                  <RefreshCw size={11} className={loadingAgents ? 'spin' : ''} />
                  Check Keys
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
                    loadSshAgents(false);
                  } else if (val === 'custom') {
                    setCustomMode(true);
                  } else {
                    setCustomMode(false);
                    await updateSettings({ sshAgentSocket: val });
                    loadSshAgents(false);
                  }
                }}
              >
                <option value="auto">Auto (Login Shell / Detected Agents)</option>
                {(sshEnv?.agents ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.status === 'detected'
                      ? `${a.label} (${a.socketPath})`
                      : `${a.label} — ${a.keyCount} key${a.keyCount === 1 ? '' : 's'} (${a.status === 'ready' ? 'ready' : a.status === 'empty' ? 'empty' : 'locked'})`}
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
                          : activeAgent.status === 'detected'
                            ? 'badge-neutral'
                            : activeAgent.status === 'empty'
                              ? 'badge-warning'
                              : 'badge-danger'
                      }`}
                    >
                      {activeAgent.status === 'detected'
                        ? 'detected'
                        : `${activeAgent.keyCount} key${activeAgent.keyCount === 1 ? '' : 's'} · ${
                            activeAgent.status === 'locked_or_unavailable'
                              ? 'locked'
                              : activeAgent.status
                          }`}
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

          {/* Saved Identity Profiles */}
          <div
            id="settings-identity-profiles"
            style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div>
              <div style={{ fontWeight: 540 }}>Saved Identity Profiles</div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Quick-switch commit authors per repo and auto-match hosts on clone/init.
              </div>
            </div>

            {settings.identityProfiles.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {settings.identityProfiles.map((p) =>
                  editingProfileId === p.id ? (
                    <div
                      key={p.id}
                      style={{
                        padding: '8px 9px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--accent)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <input
                          className="input"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder="Label"
                          aria-label="Edit profile label"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                        />
                        <input
                          className="input"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder="Name"
                          aria-label="Edit profile name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                        <input
                          className="input mono"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder="Email"
                          aria-label="Edit profile email"
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                        />
                        <input
                          className="input mono"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder="Match hosts (e.g. github.com)"
                          aria-label="Edit profile match hosts"
                          value={editHosts}
                          onChange={(e) => setEditHosts(e.target.value)}
                        />
                      </div>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setEditingProfileId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={!editName.trim() || !editEmail.trim()}
                          onClick={handleSaveEditProfile}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={p.id}
                      className="row-between"
                      style={{
                        padding: '6px 9px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-subtle)',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 12 }}>{p.label}</strong>
                          {p.matchHosts.map((h) => (
                            <span key={h} className="badge badge-neutral mono" style={{ fontSize: 10 }}>
                              {h}
                            </span>
                          ))}
                        </div>
                        <span className="muted mono truncate" style={{ fontSize: 11 }}>
                          {p.userName} &lt;{p.userEmail}&gt;
                        </span>
                      </div>
                      <div className="row" style={{ gap: 2, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          title={`Edit ${p.label}`}
                          aria-label={`Edit ${p.label}`}
                          onClick={() => startEditProfile(p)}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title={`Delete ${p.label}`}
                          aria-label={`Delete ${p.label}`}
                          onClick={() => handleDeleteProfile(p.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ),
                )}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 11.5 }}>
                No saved profiles yet. Add one below or bind an identity from the top bar popover.
              </div>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 6,
                paddingTop: 2,
              }}
            >
              <input
                className="input"
                style={{ height: 28, fontSize: 12 }}
                placeholder="Label (e.g. GitHub)"
                aria-label="Profile label"
                value={profLabel}
                onChange={(e) => setProfLabel(e.target.value)}
              />
              <input
                className="input"
                style={{ height: 28, fontSize: 12 }}
                placeholder="Name"
                aria-label="Profile name"
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
              />
              <input
                className="input mono"
                style={{ height: 28, fontSize: 12 }}
                placeholder="Email"
                aria-label="Profile email"
                value={profEmail}
                onChange={(e) => setProfEmail(e.target.value)}
              />
              <input
                className="input mono"
                style={{ height: 28, fontSize: 12 }}
                placeholder="Match hosts (e.g. github.com)"
                aria-label="Profile auto-match hosts"
                value={profHosts}
                onChange={(e) => setProfHosts(e.target.value)}
              />
            </div>
            <div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!profName.trim() || !profEmail.trim()}
                onClick={handleAddProfile}
              >
                <Plus size={12} />
                Add Profile
              </button>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div>
                <div className="row" style={{ gap: 7 }}>
                  <span style={{ fontWeight: 540 }}>GitGud Updates</span>
                  <span
                    className={`badge ${
                      updateResult?.currentChannel === 'canary' ? 'badge-warning' : 'badge-neutral'
                    }`}
                  >
                    v{updateResult?.currentVersion ?? '0.1.5'} ·{' '}
                    {updateResult?.currentChannel === 'canary' ? 'Canary' : 'Stable'}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Signed in-app updates for macOS, Windows, and Linux (AppImage).
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={updatePhase === 'checking' || isUpdating}
                onClick={() => checkUpdates(false)}
              >
                <RefreshCw size={12} className={updatePhase === 'checking' ? 'spin' : ''} /> Check Now
              </button>
            </div>

            <div
              className="toggle-row"
              onClick={() => {
                const next = !settings.allowCanaryUpdates;
                updateSettings({ allowCanaryUpdates: next }).then(() => checkUpdates(true));
              }}
            >
              <div>
                <div style={{ fontWeight: 540 }}>Allow canary releases</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Include bleeding-edge builds from the <span className="mono">canary</span> branch when checking for updates.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.allowCanaryUpdates}
                aria-label="Allow canary releases"
                className={`toggle-switch ${settings.allowCanaryUpdates ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !settings.allowCanaryUpdates;
                  updateSettings({ allowCanaryUpdates: next }).then(() => checkUpdates(true));
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </div>

            {/* Channel rows */}
            {updateResult && (
              <div className="col" style={{ gap: 6 }}>
                {[
                  { info: updateResult.stable, label: 'Stable Channel', key: 'stable' as const },
                  ...(settings.allowCanaryUpdates && updateResult.canary
                    ? [{ info: updateResult.canary, label: 'Canary Channel', key: 'canary' as const }]
                    : []),
                ].map(({ info, label, key }) => {
                  const isCurrentMatch =
                    info.available && info.latestVersion === updateResult.currentVersion;
                  const actionLabel = info.hasUpdate
                    ? key === 'canary'
                      ? 'Install Canary'
                      : 'Install Stable'
                    : key === 'canary'
                      ? 'Switch to Canary'
                      : 'Switch to Stable';
                  return (
                    <div key={key} className="update-channel-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <strong style={{ fontSize: 12 }}>{label}</strong>
                          <span
                            className={`badge ${
                              key === 'canary' ? 'badge-warning' : 'badge-neutral'
                            } mono`}
                            style={{ fontSize: 10 }}
                          >
                            {info.available ? `v${info.latestVersion}` : 'unavailable'}
                          </span>
                          {isCurrentMatch && (
                            <span className="badge badge-success" style={{ fontSize: 10 }}>
                              Installed
                            </span>
                          )}
                          {!isCurrentMatch && info.hasUpdate && (
                            <span className="badge badge-accent" style={{ fontSize: 10 }}>
                              Update
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                          {!info.available
                            ? key === 'canary'
                              ? 'No canary prerelease published yet.'
                              : 'Release metadata currently unreachable.'
                            : isCurrentMatch
                              ? 'Running this exact build.'
                              : info.hasUpdate
                                ? `Newer ${key} build available.`
                                : `Switch from v${updateResult.currentVersion} to v${info.latestVersion}.`}
                        </div>
                      </div>
                      <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                        {info.available && info.canSwitch && info.canInstallInApp && (
                          <button
                            type="button"
                            className={`btn btn-sm ${key === 'stable' && info.hasUpdate ? 'btn-success' : 'btn-primary'}`}
                            disabled={isUpdating}
                            onClick={() => installUpdate(key)}
                          >
                            <Download size={12} />
                            {isUpdating && updatingChannel === key ? 'Updating…' : actionLabel}
                          </button>
                        )}
                        {info.available && info.canSwitch && !info.canInstallInApp && (
                          <button
                            type="button"
                            className="btn btn-sm btn-success"
                            onClick={() => openExternalUrl(info.releaseUrl)}
                          >
                            <Download size={12} />
                            Download
                          </button>
                        )}
                        {info.available && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={`Open ${label} release notes`}
                            onClick={() => openExternalUrl(info.releaseUrl)}
                          >
                            <ExternalLink size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {isUpdating && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {updatePhase === 'downloading'
                    ? updateProgress !== null
                      ? `Downloading ${updatingChannel === 'canary' ? 'Canary' : 'Stable'} update… ${updateProgress}%`
                      : `Downloading ${updatingChannel === 'canary' ? 'Canary' : 'Stable'} update…`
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
                      background: updatingChannel === 'canary' ? 'var(--warning)' : 'var(--success)',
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
