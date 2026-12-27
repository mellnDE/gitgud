import {
  Activity,
  Archive,
  BarChart3,
  FileClock,
  GitBranch,
  GitCommitHorizontal,
  GitGraph,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { RepoTab } from '../../types/git';

export function RepoTabs() {
  const { activeTab, setActiveTab, settings, workingTree } = useAppStore();
  const vis = settings.visibility;

  const changedCount = workingTree
    ? workingTree.staged.length + workingTree.unstaged.length
    : 0;
  const conflictCount = workingTree?.conflicts.length ?? 0;

  const tabs: Array<{
    id: RepoTab;
    label: string;
    icon: typeof GitCommitHorizontal;
    visible: boolean;
    badge?: number;
    badgeKind?: 'warn' | 'danger';
  }> = [
    {
      id: 'changes',
      label: 'Changes',
      icon: GitCommitHorizontal,
      visible: true,
      badge: conflictCount > 0 ? conflictCount : changedCount > 0 ? changedCount : undefined,
      badgeKind: conflictCount > 0 ? 'danger' : 'warn',
    },
    { id: 'graph', label: 'Graph', icon: GitGraph, visible: vis.graph },
    { id: 'activity', label: 'Activity', icon: Activity, visible: vis.activity },
    { id: 'branches', label: 'Branches & Remotes', icon: GitBranch, visible: vis.branches },
    { id: 'stashes', label: 'Stashes', icon: Archive, visible: vis.stashes },
    { id: 'files', label: 'Files & Blame', icon: FileClock, visible: vis.files },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, visible: vis.analytics },
  ];

  return (
    <nav className="repo-tabs" aria-label="Repository modules">
      {tabs
        .filter((t) => t.visible)
        .map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              className={`repo-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className={`tab-count ${tab.badgeKind ?? ''}`}>{tab.badge}</span>
              )}
            </button>
          );
        })}
    </nav>
  );
}
