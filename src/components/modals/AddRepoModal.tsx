import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, KeyRound, X } from 'lucide-react';
import { api, pickDirectory } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { DiscoveredRepo, SshTestResult } from '../../types/git';

export function AddRepoModal() {
  const {
    addRepoModalOpen,
    addRepoInitialTab,
    closeAddRepoModal,
    refreshSummaries,
    refreshCombinedActivity,
    selectRepo,
    pushToast,
  } = useAppStore();

  const [tab, setTab] = useState<'local' | 'scan' | 'clone' | 'init'>(addRepoInitialTab);
  const [busy, setBusy] = useState(false);

  // Local tab
  const [localPath, setLocalPath] = useState('');
  const [localName, setLocalName] = useState('');

  // Scan tab
  const [scanRoot, setScanRoot] = useState('');
  const [discovered, setDiscovered] = useState<DiscoveredRepo[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  // Clone tab
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneDest, setCloneDest] = useState('');
  const [testingSsh, setTestingSsh] = useState(false);
  const [sshTestResult, setSshTestResult] = useState<SshTestResult | null>(null);

  // Init tab
  const [initPath, setInitPath] = useState('');
  const [initBranch, setInitBranch] = useState('main');
  const [initRemoteName, setInitRemoteName] = useState('origin');
  const [initRemoteUrl, setInitRemoteUrl] = useState('');

  useEffect(() => {
    if (addRepoModalOpen) {
      setTab(addRepoInitialTab);
      setDiscovered([]);
      setSelectedPaths(new Set());
      setSshTestResult(null);
    }
  }, [addRepoModalOpen, addRepoInitialTab]);

  if (!addRepoModalOpen) return null;

  const afterAdd = async (repoId: string) => {
    const cfg = await api.getConfig();
    useAppStore.setState({ repos: cfg.repos });
    await refreshSummaries();
    refreshCombinedActivity();
    closeAddRepoModal();
    await selectRepo(repoId);
  };

  const handleAddLocal = async () => {
    if (!localPath.trim()) return;
    setBusy(true);
    try {
      const repo = await api.addRepo(localPath.trim(), localName.trim() || undefined);
      pushToast('success', `Added ${repo.name}`);
      await afterAdd(repo.id);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleScan = async () => {
    if (!scanRoot.trim()) return;
    setBusy(true);
    try {
      const found = await api.scanDirectory(scanRoot.trim(), 3);
      setDiscovered(found);
      setSelectedPaths(new Set(found.filter((r) => !r.alreadyTracked).map((r) => r.path)));
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddScanned = async () => {
    setBusy(true);
    try {
      let lastId: string | null = null;
      for (const p of selectedPaths) {
        const repo = await api.addRepo(p);
        lastId = repo.id;
      }
      const cfg = await api.getConfig();
      useAppStore.setState({ repos: cfg.repos });
      await refreshSummaries();
      refreshCombinedActivity();
      closeAddRepoModal();
      pushToast('success', `Added ${selectedPaths.size} repository(ies)`);
      if (lastId && selectedPaths.size === 1) await selectRepo(lastId);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClone = async () => {
    if (!cloneUrl.trim() || !cloneDest.trim()) return;
    setBusy(true);
    try {
      const repo = await api.cloneRepository(cloneUrl.trim(), cloneDest.trim());
      pushToast('success', `Cloned ${repo.name}`);
      await afterAdd(repo.id);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInit = async () => {
    if (!initPath.trim()) return;
    setBusy(true);
    try {
      const repo = await api.initRepository({
        path: initPath.trim(),
        defaultBranch: initBranch.trim() || 'main',
        remoteName: initRemoteUrl.trim() ? initRemoteName.trim() || 'origin' : undefined,
        remoteUrl: initRemoteUrl.trim() || undefined,
      });
      pushToast('success', `Initialized ${repo.name}`);
      await afterAdd(repo.id);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={closeAddRepoModal}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Add Repository</h2>
          <button type="button" className="icon-btn" onClick={closeAddRepoModal}>
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: '10px 18px 0' }}>
          <div className="segmented" style={{ width: '100%' }}>
            {(
              [
                ['local', 'Local Folder'],
                ['scan', 'Scan Folder'],
                ['clone', 'Clone URL'],
                ['init', 'Init Repo'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                style={{ flex: 1, justifyContent: 'center' }}
                className={tab === id ? 'active' : ''}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="modal-body">
          {tab === 'local' && (
            <>
              <label className="field-label">
                Repository Path
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="/path/to/your/repo"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const p = await pickDirectory('Select Local Git Repository');
                      if (p) setLocalPath(p);
                    }}
                  >
                    <FolderOpen size={13} /> Browse
                  </button>
                </div>
              </label>
              <label className="field-label">
                Display Name (optional)
                <input
                  className="input"
                  placeholder="Defaults to folder name"
                  value={localName}
                  onChange={(e) => setLocalName(e.target.value)}
                />
              </label>
            </>
          )}

          {tab === 'scan' && (
            <>
              <label className="field-label">
                Parent Projects Directory
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="/Users/you/projects"
                    value={scanRoot}
                    onChange={(e) => setScanRoot(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const p = await pickDirectory('Select Folder to Scan');
                      if (p) setScanRoot(p);
                    }}
                  >
                    <FolderOpen size={13} /> Browse
                  </button>
                  <button type="button" className="btn btn-primary" disabled={busy || !scanRoot.trim()} onClick={handleScan}>
                    Scan
                  </button>
                </div>
              </label>
              {discovered.length > 0 && (
                <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)' }}>
                  {discovered.map((r) => (
                    <label
                      key={r.path}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 10px',
                        borderBottom: '1px solid var(--border-subtle)',
                        opacity: r.alreadyTracked ? 0.55 : 1,
                        cursor: r.alreadyTracked ? 'default' : 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        disabled={r.alreadyTracked}
                        checked={selectedPaths.has(r.path)}
                        onChange={(e) => {
                          setSelectedPaths((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(r.path);
                            else next.delete(r.path);
                            return next;
                          });
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <strong style={{ fontSize: 12.5 }}>{r.name}</strong>
                          <span className="badge badge-neutral mono">{r.branch}</span>
                          {r.alreadyTracked && <span className="badge badge-accent">tracked</span>}
                        </div>
                        <div className="mono muted truncate" style={{ fontSize: 11 }}>{r.path}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'clone' && (
            <>
              <label className="field-label">
                Remote Repository URL (HTTPS or SSH)
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="git@github.com:user/repo.git or https://…"
                    value={cloneUrl}
                    onChange={(e) => {
                      setCloneUrl(e.target.value);
                      setSshTestResult(null);
                    }}
                  />
                  {(cloneUrl.trim().startsWith('git@') || cloneUrl.trim().startsWith('ssh://')) && (
                    <button
                      type="button"
                      className="btn"
                      disabled={testingSsh}
                      onClick={async () => {
                        setTestingSsh(true);
                        try {
                          const res = await api.testSshConnection(cloneUrl.trim());
                          setSshTestResult(res);
                        } catch (err) {
                          pushToast('error', String(err));
                        } finally {
                          setTestingSsh(false);
                        }
                      }}
                    >
                      <KeyRound size={13} />
                      {testingSsh ? 'Testing…' : 'Test SSH'}
                    </button>
                  )}
                </div>
              </label>
              {sshTestResult && (
                <div
                  style={{
                    fontSize: 12,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: sshTestResult.authenticated ? 'var(--success-soft)' : 'var(--danger-soft)',
                    color: sshTestResult.authenticated ? 'var(--success-text)' : 'var(--danger-text)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                  }}
                >
                  {sshTestResult.authenticated ? (
                    <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  ) : (
                    <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  )}
                  <span style={{ wordBreak: 'break-word' }}>
                    {sshTestResult.authenticated && sshTestResult.accountName
                      ? `Authenticated as ${sshTestResult.accountName} (${sshTestResult.host})`
                      : sshTestResult.message}
                  </span>
                </div>
              )}
              <label className="field-label">
                Destination Folder
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="/path/to/new-folder"
                    value={cloneDest}
                    onChange={(e) => setCloneDest(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const p = await pickDirectory('Select Destination Parent Folder');
                      if (p) {
                        const guess = cloneUrl
                          .trim()
                          .split('/')
                          .pop()
                          ?.replace(/\.git$/, '') || 'cloned-repo';
                        setCloneDest(`${p}/${guess}`);
                      }
                    }}
                  >
                    <FolderOpen size={13} /> Browse
                  </button>
                </div>
              </label>
            </>
          )}

          {tab === 'init' && (
            <>
              <label className="field-label">
                Directory Path
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="/path/to/project"
                    value={initPath}
                    onChange={(e) => setInitPath(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const p = await pickDirectory('Select Folder to Initialize');
                      if (p) setInitPath(p);
                    }}
                  >
                    <FolderOpen size={13} /> Browse
                  </button>
                </div>
              </label>
              <label className="field-label">
                Default Branch
                <input className="input" value={initBranch} onChange={(e) => setInitBranch(e.target.value)} />
              </label>
              <div className="row" style={{ gap: 10 }}>
                <label className="field-label" style={{ width: 120 }}>
                  Remote Name
                  <input className="input" value={initRemoteName} onChange={(e) => setInitRemoteName(e.target.value)} />
                </label>
                <label className="field-label" style={{ flex: 1 }}>
                  Remote URL (optional)
                  <input
                    className="input"
                    placeholder="git@github.com:user/repo.git"
                    value={initRemoteUrl}
                    onChange={(e) => setInitRemoteUrl(e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={closeAddRepoModal}>
            Cancel
          </button>
          {tab === 'local' && (
            <button type="button" className="btn btn-primary" disabled={busy || !localPath.trim()} onClick={handleAddLocal}>
              {busy ? 'Adding…' : 'Add Repository'}
            </button>
          )}
          {tab === 'scan' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || selectedPaths.size === 0}
              onClick={handleAddScanned}
            >
              Add Selected ({selectedPaths.size})
            </button>
          )}
          {tab === 'clone' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !cloneUrl.trim() || !cloneDest.trim()}
              onClick={handleClone}
            >
              {busy ? 'Cloning…' : 'Clone & Track'}
            </button>
          )}
          {tab === 'init' && (
            <button type="button" className="btn btn-primary" disabled={busy || !initPath.trim()} onClick={handleInit}>
              {busy ? 'Initializing…' : 'Initialize & Track'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
