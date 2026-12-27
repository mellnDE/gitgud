import { RefreshCw, X } from 'lucide-react';
import { openExternalUrl } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { ThemeMode } from '../../types/git';

export function SettingsModal() {
  const {
    settingsModalOpen,
    setSettingsModalOpen,
    settings,
    updateSettings,
    gitVersion,
    updateInfo,
    checkUpdates,
  } = useAppStore();

  if (!settingsModalOpen) return null;

  return (
    <div className="modal-backdrop" onClick={() => setSettingsModalOpen(false)}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Settings</h2>
          <button type="button" className="icon-btn" onClick={() => setSettingsModalOpen(false)}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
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
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row-between">
              <div>
                <div style={{ fontWeight: 540 }}>GitGud Updates</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Current version: v{updateInfo?.currentVersion ?? '0.1.1'}
                  {updateInfo?.hasUpdate && ` · v${updateInfo.latestVersion} available`}
                </div>
              </div>
              <div className="row">
                {updateInfo?.hasUpdate && (
                  <button type="button" className="btn btn-sm btn-success" onClick={() => openExternalUrl(updateInfo.releaseUrl)}>
                    Download
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => checkUpdates(false)}>
                  <RefreshCw size={12} /> Check Now
                </button>
              </div>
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
