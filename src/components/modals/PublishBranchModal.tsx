import { useState } from 'react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { RemoteInfo } from '../../types/git';

interface Props {
  existingBranch?: string;
  branchName: string;
  remotes: RemoteInfo[];
  onClose: () => void;
  onPublished: () => void;
}

export function PublishBranchModal({ existingBranch, branchName, remotes, onClose, onPublished }: Props) {
  const [name, setName] = useState(branchName);
  const [remoteName, setRemoteName] = useState(remotes.find((remote) => remote.name === 'origin')?.name ?? remotes[0]?.name ?? '');
  const [startPoint, setStartPoint] = useState('HEAD');
  const [checkout, setCheckout] = useState(false);
  const { busyAction, runRepoAction, bumpRefresh, refreshWorkingTree } = useAppStore();
  const remote = remotes.find((item) => item.name === remoteName);

  return (
    <div className="modal-backdrop" onClick={() => { if (!busyAction) onClose(); }}>
      <form className="modal-card" aria-labelledby="publish-branch-title" role="dialog" aria-modal="true"
        onClick={(event) => event.stopPropagation()}
        onSubmit={async (event) => {
          event.preventDefault();
          if (busyAction || !remote || !name.trim() || (!existingBranch && !startPoint.trim())) return;
          const repoId = useAppStore.getState().activeRepoId;
          const ok = await runRepoAction(
            'publish-branch',
            (id) => api.publishBranch(id, name.trim(), remote.name, existingBranch ? undefined : startPoint.trim(), checkout),
            `Published ${name.trim()} to ${remote.name}`,
          );
          if (ok) {
            onPublished();
          } else if (!existingBranch && repoId) {
            await refreshWorkingTree(repoId);
            bumpRefresh();
            const created = await api.listBranches(repoId).then((branches) =>
              branches.some((branch) => !branch.isRemote && branch.name === name.trim()),
            ).catch(() => false);
            if (created) onClose();
          }
        }}>
        <div className="modal-header">
          <h2 className="modal-title" id="publish-branch-title">{existingBranch ? 'Publish Branch' : 'Create & Publish Branch'}</h2>
        </div>
        <div className="modal-body col">
          <label className="field-label">Branch name
            <input className="input mono" value={name} onChange={(event) => setName(event.target.value)} readOnly={Boolean(existingBranch)} />
          </label>
          {!existingBranch && (
            <label className="field-label">Starting branch or commit
              <input className="input mono" value={startPoint} onChange={(event) => setStartPoint(event.target.value)} />
            </label>
          )}
          <label className="field-label">Remote
            <select className="input" value={remoteName} onChange={(event) => setRemoteName(event.target.value)}>
              {remotes.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
          </label>
          {!existingBranch && (
            <label className="row">
              <input type="checkbox" checked={checkout} onChange={(event) => setCheckout(event.target.checked)} />
              Switch to the new branch locally
            </label>
          )}
          <p className="muted">Publishing uses the remote's Push URL and sets the upstream. A remote branch with a different tip stays intact.</p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={Boolean(busyAction)} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit"
            disabled={Boolean(busyAction) || !remote || !name.trim() || (!existingBranch && !startPoint.trim())}>
            {existingBranch ? 'Publish' : 'Create & Publish'}
          </button>
        </div>
      </form>
    </div>
  );
}
