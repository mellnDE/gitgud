import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, TerminalSquare, Trash2, X } from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store/useAppStore';

export function CommandLogDrawer() {
  const {
    consoleOpen,
    setConsoleOpen,
    commandLogs,
    clearLogs,
    activeRepoId,
    refreshWorkingTree,
    refreshSummaries,
    bumpRefresh,
    pushToast,
  } = useAppStore();

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [running, setRunning] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (consoleOpen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [commandLogs.length, consoleOpen]);

  if (!consoleOpen) return null;

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runCustom = async () => {
    const cmd = input.trim();
    if (!cmd || !activeRepoId) {
      if (!activeRepoId) pushToast('info', 'Select a repository first to run git commands');
      return;
    }
    setRunning(true);
    setHistory((h) => [cmd, ...h.slice(0, 39)]);
    setHistIdx(-1);
    setInput('');
    try {
      await api.runCustomGitCommand(activeRepoId, cmd);
      await Promise.all([refreshWorkingTree(activeRepoId), refreshSummaries()]);
      bumpRefresh();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="console-drawer" aria-label="Git Command Log">
      <div className="console-header">
        <span className="row" style={{ gap: 6 }}>
          <TerminalSquare size={13} />
          Git Command Log
          <span className="badge badge-neutral tabular">{commandLogs.length}</span>
        </span>
        <div className="row" style={{ gap: 4 }}>
          <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} title="Clear logs" onClick={clearLogs}>
            <Trash2 size={12} />
          </button>
          <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} title="Hide console" onClick={() => setConsoleOpen(false)}>
            <X size={13} />
          </button>
        </div>
      </div>

      <div ref={listRef} className="console-list">
        {commandLogs.length === 0 ? (
          <div style={{ padding: 14, color: 'var(--text-muted)' }}>
            Executed Git commands will appear here live.
          </div>
        ) : (
          commandLogs.map((entry) => {
            const isOpen = expanded.has(entry.id);
            const hasOutput = Boolean(entry.stdout.trim() || entry.stderr.trim());
            return (
              <div key={entry.id} className="console-entry">
                <div className="console-entry-head" onClick={() => hasOutput && toggleExpand(entry.id)}>
                  {hasOutput ? (
                    isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />
                  ) : (
                    <span style={{ width: 12 }} />
                  )}
                  <span
                    className={`badge ${entry.exitCode === 0 ? 'badge-ahead' : 'badge-conflict'}`}
                    style={{ fontSize: 10 }}
                  >
                    {entry.exitCode}
                  </span>
                  {entry.repoName && <span className="muted">{entry.repoName}</span>}
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {entry.command}
                  </span>
                  <span className="muted tabular">{entry.durationMs}ms</span>
                </div>
                {isOpen && hasOutput && (
                  <pre className="console-output">
                    {[entry.stdout.trim(), entry.stderr.trim()].filter(Boolean).join('\n')}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="console-input-bar">
        <span style={{ color: 'var(--accent-text)', fontWeight: 600 }}>$ git</span>
        <input
          placeholder={activeRepoId ? 'status -sb, log -n 5 --oneline, branch -vv…' : 'Open a repository to run custom git commands…'}
          disabled={running || !activeRepoId}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') runCustom();
            if (e.key === 'ArrowUp' && history.length > 0) {
              e.preventDefault();
              const next = Math.min(histIdx + 1, history.length - 1);
              setHistIdx(next);
              setInput(history[next]);
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = Math.max(histIdx - 1, -1);
              setHistIdx(next);
              setInput(next === -1 ? '' : history[next]);
            }
          }}
        />
      </div>
    </section>
  );
}
