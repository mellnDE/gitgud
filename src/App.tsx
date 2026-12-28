import { useEffect } from 'react';
import { CommandPalette } from './components/layout/CommandPalette';
import { RepoTabs } from './components/layout/RepoTabs';
import { Sidebar } from './components/layout/Sidebar';
import { TitleBar } from './components/layout/TitleBar';
import { ToastContainer } from './components/layout/ToastContainer';
import { TopBar } from './components/layout/TopBar';
import { AddRepoModal } from './components/modals/AddRepoModal';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { EditRepoModal } from './components/modals/EditRepoModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { ActivityView } from './components/views/ActivityView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { BranchesView } from './components/views/BranchesView';
import { ChangesView } from './components/views/ChangesView';
import { CommandLogDrawer } from './components/views/CommandLogDrawer';
import { CommitGraphView } from './components/views/CommitGraphView';
import { DashboardView } from './components/views/DashboardView';
import { RepoFilesView } from './components/views/RepoFilesView';
import { StashesView } from './components/views/StashesView';
import { useAppStore } from './store/useAppStore';

export function App() {
  const {
    init,
    activeRepoId,
    activeTab,
    sidebarCollapsed,
    setSidebarCollapsed,
    consoleOpen,
    setConsoleOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    settings,
    setUiZoom,
    adjustUiZoom,
  } = useAppStore();

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      } else if (key === 'b') {
        e.preventDefault();
        setSidebarCollapsed(!sidebarCollapsed);
      } else if (e.key === '`') {
        e.preventDefault();
        if (settings.visibility.commandLog) {
          setConsoleOpen(!consoleOpen);
        }
      } else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        adjustUiZoom(0.1);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        adjustUiZoom(-0.1);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        setUiZoom(1.0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commandPaletteOpen,
    sidebarCollapsed,
    consoleOpen,
    settings.visibility.commandLog,
    setCommandPaletteOpen,
    setSidebarCollapsed,
    setConsoleOpen,
    setUiZoom,
    adjustUiZoom,
  ]);

  const renderRepoView = () => {
    switch (activeTab) {
      case 'graph':
        return <CommitGraphView />;
      case 'activity':
        return <ActivityView />;
      case 'branches':
        return <BranchesView key={activeRepoId} />;
      case 'stashes':
        return <StashesView />;
      case 'files':
        return <RepoFilesView />;
      case 'analytics':
        return <AnalyticsView />;
      case 'changes':
      default:
        return <ChangesView />;
    }
  };

  return (
    <div className="app-root">
      <TitleBar />
      <div className="app-shell">
        <Sidebar />
        <div className="main-column">
          <TopBar />
          {activeRepoId ? (
            <>
              <RepoTabs />
              <main className="workspace-area">{renderRepoView()}</main>
            </>
          ) : (
            <main className="workspace-area">
              <DashboardView />
            </main>
          )}
          {settings.visibility.commandLog && <CommandLogDrawer />}
        </div>
      </div>

      <CommandPalette />
      <AddRepoModal />
      <EditRepoModal />
      <SettingsModal />
      <ConfirmModal />
      <ToastContainer />
    </div>
  );
}

export default App;
