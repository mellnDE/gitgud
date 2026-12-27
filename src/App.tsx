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
import { FileHistoryBlameView } from './components/views/FileHistoryBlameView';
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
  } = useAppStore();

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed(!sidebarCollapsed);
      } else if (mod && e.key === '`') {
        e.preventDefault();
        if (settings.visibility.commandLog) {
          setConsoleOpen(!consoleOpen);
        }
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
  ]);

  const renderRepoView = () => {
    switch (activeTab) {
      case 'graph':
        return <CommitGraphView />;
      case 'activity':
        return <ActivityView />;
      case 'branches':
        return <BranchesView />;
      case 'stashes':
        return <StashesView />;
      case 'files':
        return <FileHistoryBlameView />;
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
