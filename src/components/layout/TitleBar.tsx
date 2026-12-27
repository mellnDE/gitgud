import { useEffect, useState, type MouseEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Copy,
  Minus,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { detectPlatform, isTauri } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';

export function TitleBar() {
  const {
    repos,
    summaries,
    activeRepoId,
    workingTree,
    settings,
    sidebarCollapsed,
    updateResult,
    setSidebarCollapsed,
    setCommandPaletteOpen,
    setSettingsModalOpen,
    setUiZoom,
    cycleTheme,
  } = useAppStore();

  const platform = detectPlatform();
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let disposed = false;

    const syncState = async () => {
      try {
        const [isMax, isFs] = await Promise.all([win.isMaximized(), win.isFullscreen()]);
        if (!disposed) {
          setMaximized(isMax);
          setFullscreen(isFs);
        }
      } catch {
        // Ignore transient window query errors
      }
    };

    syncState();
    win
      .onResized(() => {
        syncState();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? null;
  const activeSummary = summaries.find((s) => s.id === activeRepoId) ?? null;
  const currentBranch = workingTree?.branch ?? activeSummary?.branch ?? '';
  const ThemeIcon = settings.theme === 'dark' ? Moon : settings.theme === 'light' ? Sun : Monitor;

  const handleDragMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea, a, [data-no-drag]')) return;
    if (!isTauri()) return;
    const win = getCurrentWindow();
    if (e.detail === 2) {
      win.toggleMaximize().catch(() => {});
    } else {
      win.startDragging().catch(() => {});
    }
  };

  const handleMinimize = () => {
    if (!isTauri()) return;
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    if (!isTauri()) {
      setMaximized((v) => !v);
      return;
    }
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    if (!isTauri()) return;
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <header
      className={`titlebar ${platform === 'macos' ? 'macos' : ''} ${fullscreen ? 'fullscreen' : ''}`}
      data-tauri-drag-region
      onMouseDown={handleDragMouseDown}
    >
      <div className="titlebar-left" data-tauri-drag-region>
        {platform === 'macos' && !fullscreen && (
          <div className="titlebar-macos-spacer" data-tauri-drag-region />
        )}
        <div className="titlebar-brand" data-tauri-drag-region>
          <img src="/icon.png" alt="GitGud logo" className="titlebar-brand-icon" />
          <span>GitGud</span>
        </div>
        <button
          type="button"
          className="icon-btn titlebar-icon-btn"
          title={sidebarCollapsed ? 'Expand sidebar (⌘B)' : 'Collapse sidebar (⌘B)'}
          aria-label="Toggle sidebar"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
      </div>

      <div className="titlebar-center" data-tauri-drag-region>
        <button
          type="button"
          className="titlebar-center-btn"
          data-no-drag
          onClick={() => setCommandPaletteOpen(true)}
          title="Search repositories & commands (⌘K)"
        >
          <Search size={12} className="muted" />
          {activeRepo ? (
            <span className="row" style={{ gap: 5, minWidth: 0 }}>
              <span
                className="repo-color-dot"
                style={{ background: activeRepo.color, marginTop: 0, width: 7, height: 7 }}
              />
              <span className="truncate" style={{ fontWeight: 560 }}>
                {activeRepo.name}
              </span>
              {currentBranch && (
                <span className="muted mono truncate" style={{ fontSize: 11, maxWidth: 140 }}>
                  / {currentBranch}
                </span>
              )}
            </span>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>
              GitGud · Projects
            </span>
          )}
          <span className="kbd" style={{ marginLeft: 4 }}>
            ⌘K
          </span>
        </button>
      </div>

      <div className="titlebar-right" data-tauri-drag-region>
        {Math.round((settings.uiZoom || 1) * 100) !== 100 && (
          <button
            type="button"
            className="btn btn-sm btn-ghost titlebar-zoom-btn tabular"
            onClick={() => setUiZoom(1.0)}
            title="Click to reset UI scale (⌘/Ctrl+0)"
          >
            {Math.round((settings.uiZoom || 1) * 100)}%
          </button>
        )}

        {(() => {
          const stableUpd = updateResult?.stable.hasUpdate ? updateResult.stable : null;
          const canaryUpd =
            settings.allowCanaryUpdates && updateResult?.canary?.hasUpdate
              ? updateResult.canary
              : null;
          const target = canaryUpd && !stableUpd ? canaryUpd : stableUpd ?? canaryUpd;
          if (!target) return null;
          return (
            <button
              type="button"
              className="btn btn-sm btn-success titlebar-update-btn"
              onClick={() => setSettingsModalOpen(true)}
              title="Open Settings to install update"
            >
              <Sparkles size={11} />
              <span>v{target.latestVersion}</span>
            </button>
          );
        })()}

        <button
          type="button"
          className="icon-btn titlebar-icon-btn"
          title={`Theme: ${settings.theme} (click to cycle)`}
          aria-label="Toggle theme"
          onClick={cycleTheme}
        >
          <ThemeIcon size={14} />
        </button>

        {platform !== 'macos' && (
          <div className="titlebar-win-controls">
            <button
              type="button"
              className="titlebar-win-btn"
              title="Minimize"
              aria-label="Minimize window"
              onClick={handleMinimize}
            >
              <Minus size={13} strokeWidth={1.7} />
            </button>
            <button
              type="button"
              className="titlebar-win-btn"
              title={maximized ? 'Restore' : 'Maximize'}
              aria-label={maximized ? 'Restore window' : 'Maximize window'}
              onClick={handleToggleMaximize}
            >
              {maximized ? (
                <Copy size={11} strokeWidth={1.7} style={{ transform: 'scaleX(-1)' }} />
              ) : (
                <Square size={11} strokeWidth={1.7} />
              )}
            </button>
            <button
              type="button"
              className="titlebar-win-btn close"
              title="Close"
              aria-label="Close window"
              onClick={handleClose}
            >
              <X size={14} strokeWidth={1.7} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
