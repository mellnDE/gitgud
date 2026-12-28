import { useEffect, useState } from 'react';
import { ExternalLink, FolderOpen, GitCompare, History } from 'lucide-react';
import { api, openExternalUrl, pickDirectory } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { BranchComparison, BranchInfo, ReflogEntry, RemoteInfo, WorktreeInfo } from '../../types/git';

function refFor(branch: BranchInfo): string {
  return `refs/${branch.isRemote ? 'remotes' : 'heads'}/${branch.name}`;
}

export function pullRequestUrl(base: string, head: string, remotes: RemoteInfo[], forge: 'github' | 'gitea'): string | undefined {
  const orderedRemotes = [...remotes].sort((a, b) => b.name.length - a.name.length);
  const remoteFor = (ref: string) => orderedRemotes.find((item) => ref.startsWith(`refs/remotes/${item.name}/`));
  const remote = remoteFor(base);
  if (!remote?.webUrl || remote.name !== remoteFor(head)?.name) return;
  try {
    const url = new URL(remote.webUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    const prefix = `refs/remotes/${remote.name}/`;
    const baseName = base.slice(prefix.length);
    const headName = head.slice(prefix.length);
    if (!baseName || !headName || baseName === headName) return;
    url.pathname = `${url.pathname.replace(/\/$/, '')}/compare/${encodeURIComponent(baseName)}...${encodeURIComponent(headName)}`;
    url.search = forge === 'github' ? '?expand=1' : '';
    url.hash = '';
    return url.href;
  } catch {
    return;
  }
}

interface Props {
  repoId: string;
  branches: BranchInfo[];
  remotes: RemoteInfo[];
}

export function CompareBranches({ repoId, branches, remotes }: Props) {
  const refreshNonce = useAppStore((store) => store.refreshNonce);
  const [base, setBase] = useState('');
  const [head, setHead] = useState('');
  const [forge, setForge] = useState<'github' | 'gitea' | ''>('');
  const [result, setResult] = useState<{ base: string; head: string; comparison: BranchComparison; refreshNonce: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = branches.filter((branch) => !branch.isRemote || !branch.name.endsWith('/HEAD'));
  const baseRef = options.some((branch) => refFor(branch) === base) ? base : refForOrEmpty(options.find((branch) => branch.name === 'main') ?? options[0]);
  const headRef = options.some((branch) => refFor(branch) === head) ? head : refForOrEmpty(options.find((branch) => branch.isCurrent) ?? options[1]);
  const comparison = result?.base === baseRef && result.head === headRef && result.refreshNonce === refreshNonce ? result.comparison : undefined;
  const remoteLink = forge && comparison ? pullRequestUrl(baseRef, headRef, remotes, forge) : undefined;

  return (
    <details className="panel-card">
      <summary><GitCompare size={14} /> Compare Branches</summary>
      <form className="col" style={{ gap: 8 }} onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !baseRef || !headRef || baseRef === headRef) return;
        setBusy(true);
        setError('');
        setResult(undefined);
        try {
          setResult({ base: baseRef, head: headRef, refreshNonce, comparison: await api.compareBranches(repoId, baseRef, headRef) });
        } catch (failure) {
          setError(String(failure));
        } finally {
          setBusy(false);
        }
      }}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label className="field-label">Base branch
            <select className="input" value={baseRef} onChange={(event) => setBase(event.target.value)}>
              {options.map((branch) => <option key={refFor(branch)} value={refFor(branch)}>{branch.name}</option>)}
            </select>
          </label>
          <label className="field-label">Source branch
            <select className="input" value={headRef} onChange={(event) => setHead(event.target.value)}>
              {options.map((branch) => <option key={refFor(branch)} value={refFor(branch)}>{branch.name}</option>)}
            </select>
          </label>
          <button type="submit" className="btn btn-sm" disabled={busy || !baseRef || !headRef || baseRef === headRef}>Compare</button>
        </div>
        {error && <p role="status">{error}</p>}
        {comparison && (
          <>
            <p>{comparison.headOnly} source-only · {comparison.baseOnly} base-only commits</p>
            {comparison.commits.length > 0 && (
              <ul aria-label="Recent source commits">
                {comparison.commits.map((commit) => <li key={commit.sha}><code>{commit.sha.slice(0, 8)}</code> {commit.subject}</li>)}
              </ul>
            )}
            {pullRequestUrl(baseRef, headRef, remotes, 'gitea') ? (
              <div className="row">
                <label className="field-label">Git host
                  <select className="input" value={forge} onChange={(event) => setForge(event.target.value as typeof forge)}>
                    <option value="">Select a host</option>
                    <option value="github">GitHub</option>
                    <option value="gitea">Gitea / Forgejo</option>
                  </select>
                </label>
                <button type="button" className="btn btn-sm" disabled={!remoteLink}
                  onClick={() => { if (remoteLink) void openExternalUrl(remoteLink).catch((err) => setError(String(err))); }}>
                  <ExternalLink size={12} /> Open Pull Request Page
                </button>
              </div>
            ) : <p className="muted">Fetch and select two branches from the same remote to open its pull request page.</p>}
          </>
        )}
      </form>
    </details>
  );
}

function refForOrEmpty(branch?: BranchInfo): string {
  return branch ? refFor(branch) : '';
}

export function ReflogPanel({ repoId }: { repoId: string }) {
  const [entries, setEntries] = useState<ReflogEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<ReflogEntry>();
  const [name, setName] = useState('');
  const { busyAction, runRepoAction } = useAppStore();

  async function load() {
    setLoading(true);
    setError('');
    try {
      setEntries(await api.listHeadReflog(repoId));
      setLoaded(true);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="panel-card">
      <summary><History size={14} /> Reflog &amp; Recovery</summary>
      <div className="col" style={{ gap: 8 }}>
        <p className="muted">Recent HEAD activity for this working directory. Recover a commit by creating a local branch at it.</p>
        <div><button type="button" className="btn btn-sm" disabled={loading} onClick={() => void load()}>{loaded ? 'Refresh Reflog' : 'Load Reflog'}</button></div>
        {error && <p role="status">{error}</p>}
        {loaded && entries.length === 0 && <p className="muted">No entries.</p>}
        {selected && (
          <form className="row" onSubmit={async (event) => {
            event.preventDefault();
            if (busyAction || !name.trim()) return;
            if (await runRepoAction('recover-branch', (id) => api.createBranch(id, name.trim(), selected.sha, false), `Recovered ${name.trim()}`)) {
              setSelected(undefined);
            }
          }}>
            <label className="field-label">Recovery branch at {selected.sha.slice(0, 8)}
              <input className="input mono" value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <button type="submit" className="btn btn-sm btn-primary" disabled={Boolean(busyAction) || !name.trim()}>Create Recovery Branch</button>
            <button type="button" className="btn btn-sm" onClick={() => setSelected(undefined)}>Cancel</button>
          </form>
        )}
        {entries.length > 0 && (
          <div className="data-table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
            <table className="data-table">
              <thead><tr><th>Entry</th><th>Commit</th><th>Action</th><th /></tr></thead>
              <tbody>{entries.map((entry) => (
                <tr key={entry.selector}>
                  <td className="mono">{entry.selector}</td><td className="mono">{entry.sha.slice(0, 8)}</td><td>{entry.message}</td>
                  <td><button type="button" className="btn btn-sm" disabled={Boolean(busyAction)} onClick={() => {
                    setSelected(entry);
                    setName(`recover/${entry.sha.slice(0, 8)}`);
                  }}>Recover</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}

export function WorktreePanel({ repoId, branches }: Omit<Props, 'remotes'>) {
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [path, setPath] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [error, setError] = useState('');
  const { refreshNonce, busyAction, runRepoAction, askConfirm } = useAppStore();
  const local = branches.filter((branch) => !branch.isRemote);
  const available = local.filter((branch) => !branch.isCurrent && !worktrees.some((tree) => !tree.prunable && tree.branch === branch.name));
  const start = local.some((branch) => branch.name === selectedBranch) ? selectedBranch : '';
  const eligible = newBranch.trim() ? local : available;

  useEffect(() => {
    let cancelled = false;
    api.listWorktrees(repoId).then((value) => {
      if (!cancelled) {
        setWorktrees(value);
        setError('');
      }
    }).catch((failure) => { if (!cancelled) setError(String(failure)); });
    return () => { cancelled = true; };
  }, [repoId, refreshNonce]);

  return (
    <details className="panel-card">
      <summary><FolderOpen size={14} /> Worktrees</summary>
      <div className="col" style={{ gap: 8 }}>
        {error && <p role="status">{error}</p>}
        <ul aria-label="Working directories">
          {worktrees.map((tree) => (
            <li key={tree.path} className="row" style={{ flexWrap: 'wrap' }}>
              <span className="mono">{tree.path}</span>
              <span className="muted">{tree.branch ?? (tree.bare ? 'bare' : tree.head?.slice(0, 8) ?? 'detached')}</span>
              {tree.locked && <span className="badge badge-neutral">locked</span>}
              {tree.prunable && <span className="badge badge-neutral">unavailable</span>}
              <button type="button" className="btn btn-sm" disabled={tree.prunable}
                onClick={() => void api.openWorktreeFolder(repoId, tree.path).catch((failure) => setError(String(failure)))}>Open Folder</button>
              <button type="button" className="btn btn-sm btn-danger"
                disabled={Boolean(busyAction) || tree.isMain || tree.isCurrent}
                title={tree.isMain ? 'Main worktree' : tree.isCurrent ? 'Currently open worktree' : undefined}
                onClick={() => askConfirm({
                  title: 'Remove Worktree?',
                  description: `${tree.path}\n${tree.branch ? `Branch: ${tree.branch}` : 'Detached HEAD'}\nGit will delete this working directory. The branch and its commits will be kept.`,
                  confirmLabel: 'Remove Worktree',
                  danger: true,
                  onConfirm: () => runRepoAction('remove-worktree', (id) => {
                    if (id !== repoId) throw new Error('The active repository changed. Open Remove Worktree again.');
                    return api.removeWorktree(id, tree.path);
                  }, 'Removed worktree'),
                })}>
                Remove Worktree
              </button>
            </li>
          ))}
        </ul>
        <form className="col" style={{ gap: 8 }} onSubmit={async (event) => {
          event.preventDefault();
          if (busyAction || !path.trim() || !eligible.some((branch) => branch.name === start)) return;
          const name = newBranch.trim() || undefined;
          if (await runRepoAction('add-worktree', (id) => api.addWorktree(id, path.trim(), start, name), 'Created worktree')) {
            setPath('');
            setNewBranch('');
            setSelectedBranch('');
          }
        }}>
          <label className="field-label">New branch name (optional)
            <input className="input mono" value={newBranch} onChange={(event) => setNewBranch(event.target.value)} placeholder="feat/parallel-work" />
          </label>
          <label className="field-label">{newBranch.trim() ? 'Start from branch' : 'Existing branch'}
            <select className="input" value={eligible.some((branch) => branch.name === start) ? start : ''}
              onChange={(event) => setSelectedBranch(event.target.value)}>
              <option value="">Select a branch</option>
              {eligible.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
            </select>
          </label>
          <label className="field-label">Worktree folder
            <input className="input mono" value={path} onChange={(event) => setPath(event.target.value)} />
          </label>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={async () => {
              try {
                const folder = await pickDirectory('Select an empty worktree folder');
                if (folder) setPath(folder);
              } catch (failure) {
                setError(String(failure));
              }
            }}>Browse</button>
            <button className="btn btn-sm btn-primary" type="submit"
              disabled={Boolean(busyAction) || !path.trim() || !eligible.some((branch) => branch.name === start)}>Add Worktree</button>
          </div>
        </form>
      </div>
    </details>
  );
}
