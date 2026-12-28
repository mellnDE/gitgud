import { useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';
import type { RemoteInfo } from '../../types/git';

interface RemoteUrlsModalProps {
  repoId: string;
  remote: RemoteInfo | null;
  onClose: () => void;
}

export function isSshRemoteUrl(url: string) {
  return /^(?:ssh|git\+ssh|ssh\+git):\/\//i.test(url)
    || (!url.includes('://') && !url.includes('::') && /^[^/\\:]+:[^/\\]/.test(url))
    || /^(?:[^@/]+@)?\[[^\]]+\]:/.test(url);
}

export function RemoteUrlsModal({ repoId, remote, onClose }: RemoteUrlsModalProps) {
  const { busyAction, runRepoAction } = useAppStore();
  const [name, setName] = useState(remote?.name ?? '');
  const [fetchUrl, setFetchUrl] = useState(remote?.fetchUrl ?? '');
  const initialPush = remote?.explicitPushUrls[0] ?? '';
  const [pushUrl, setPushUrl] = useState(initialPush);
  const [tested, setTested] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const multiplePushUrls = (remote?.explicitPushUrls.length ?? 0) > 1;
  const fetch = fetchUrl.trim();
  const push = pushUrl.trim();
  const https = /^https:\/\//i.test(fetch);
  const changedFetch = remote?.fetchUrl !== fetch;
  const changedPush = !multiplePushUrls && initialPush !== push;
  const canSave = Boolean(name.trim() && fetch && (changedFetch || changedPush));
  const disabled = pending || Boolean(busyAction);

  const changeFetch = (value: string) => {
    if (remote && !multiplePushUrls && !push.trim() && !initialPush
      && isSshRemoteUrl(remote.pushUrl) && /^https:\/\//i.test(value.trim())
      && !/^https:\/\//i.test(fetch)) {
      setPushUrl(remote.pushUrl);
    }
    setFetchUrl(value);
    setError('');
    setMessage('');
  };

  const test = async () => {
    setPending(true);
    setError('');
    setMessage('');
    setTested(null);
    try {
      await api.testHttpsFetchUrl(repoId, fetch);
      setTested(fetch);
      setMessage('HTTPS read succeeded. Confirm that this URL points to the same repository as the Push URL.');
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    } finally {
      setPending(false);
    }
  };

  const suggest = async () => {
    setPending(true);
    setError('');
    setMessage('');
    try {
      const suggestion = await api.suggestHttpsFetchUrl(fetch);
      if (!suggestion) {
        setError('Enter the HTTPS clone URL from your Git host. This SSH address could not be converted.');
        return;
      }
      if (!push && !multiplePushUrls) setPushUrl(remote?.fetchUrl === fetch ? remote.pushUrl || fetch : fetch);
      setFetchUrl(suggestion);
      setMessage('Check the host and path. SSH ports and aliases may differ from the HTTPS clone URL.');
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  };

  const save = async () => {
    if (!canSave || disabled || useAppStore.getState().activeRepoId !== repoId) return;
    if (changedFetch && https && (isSshRemoteUrl(push) || multiplePushUrls) && tested !== fetch) {
      if (!(await test())) return;
    }
    if (useAppStore.getState().activeRepoId !== repoId) return;
    const remoteName = name.trim();
    const ok = await runRepoAction(
      'save-remote',
      () => remote
        ? api.setRemoteUrls(repoId, remoteName, changedFetch ? fetch : undefined, changedPush ? push : undefined)
        : api.addRemote(repoId, remoteName, fetch, push || undefined),
      `Saved remote ${remoteName}`,
    );
    if (ok) onClose();
  };

  return (
    <div className="modal-backdrop" onClick={() => { if (!disabled) onClose(); }}>
      <form className="modal-card" style={{ maxWidth: 560 }}
        role="dialog" aria-modal="true" aria-labelledby="remote-urls-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="modal-header">
          <h2 className="modal-title" id="remote-urls-title">{remote ? `Edit remote ${remote.name}` : 'Add remote'}</h2>
          <button type="button" className="icon-btn" aria-label="Close remote editor" disabled={disabled} onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          {!remote && (
            <label className="field-label">
              Remote name
              <input className="input mono" placeholder="origin" value={name} disabled={disabled}
                onChange={(event) => setName(event.target.value)} />
            </label>
          )}
          <label className="field-label">
            Fetch URL
            <input className="input mono" placeholder="https://host/owner/repository.git" value={fetchUrl}
              disabled={disabled} onChange={(event) => changeFetch(event.target.value)} />
          </label>
          <label className="field-label">
            Push URL (optional)
            <input className="input mono" value={multiplePushUrls ? remote?.explicitPushUrls.join(', ') : pushUrl}
              placeholder="Use the Fetch URL" disabled={disabled || multiplePushUrls}
              onChange={(event) => setPushUrl(event.target.value)} />
          </label>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            {multiplePushUrls
              ? 'Existing Push URLs are preserved. You can edit them in Git.'
              : 'Use the same repository for both URLs. HTTPS and SSH authenticate separately.'}
          </p>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {isSshRemoteUrl(fetch) && (
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => void suggest()}>
                Suggest HTTPS for fetch
              </button>
            )}
            {https && (
              <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => void test()}>
                Test HTTPS access
              </button>
            )}
          </div>
          {message && <span role="status" className="muted" style={{ fontSize: 12 }}>{message}</span>}
          {error && <span role="alert" style={{ color: 'var(--danger-text)', fontSize: 12 }}>{error}</span>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={disabled} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={disabled || !canSave}>
            {pending ? 'Checking…' : 'Save remote'}
          </button>
        </div>
      </form>
    </div>
  );
}
