import { useMemo, useState } from 'react';
import { Columns2, FileCode2, Minus, Plus, Rows3, Undo2 } from 'lucide-react';
import { tokenizeLine } from '../../lib/syntax';
import type { DiffHunk, DiffLine, DiffResult } from '../../types/git';

interface Props {
  diff: DiffResult | null;
  staged?: boolean;
  onHunkAction?: (hunkIndex: number, mode: 'stage' | 'unstage' | 'discard') => void;
  title?: string;
}

export function HighlightedCode({ line, filePath }: { line: string; filePath?: string }) {
  const tokens = useMemo(() => tokenizeLine(line, filePath), [line, filePath]);
  return (
    <>
      {tokens.map((tok, i) => (
        <span key={i} className={`tok-${tok.type}`}>
          {tok.text}
        </span>
      ))}
    </>
  );
}

function buildSplitPairs(lines: DiffLine[]): Array<{ left: DiffLine | null; right: DiffLine | null }> {
  const pairs: Array<{ left: DiffLine | null; right: DiffLine | null }> = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === 'context' || cur.kind === 'meta') {
      pairs.push({ left: cur, right: cur });
      i += 1;
    } else if (cur.kind === 'del') {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i].kind === 'del') {
        dels.push(lines[i]);
        i += 1;
      }
      while (i < lines.length && lines[i].kind === 'add') {
        adds.push(lines[i]);
        i += 1;
      }
      const max = Math.max(dels.length, adds.length);
      for (let k = 0; k < max; k += 1) {
        pairs.push({ left: dels[k] ?? null, right: adds[k] ?? null });
      }
    } else if (cur.kind === 'add') {
      pairs.push({ left: null, right: cur });
      i += 1;
    } else {
      i += 1;
    }
  }
  return pairs;
}

export function DiffViewer({ diff, staged = false, onHunkAction, title }: Props) {
  const [mode, setMode] = useState<'unified' | 'split'>('unified');

  if (!diff) {
    return (
      <div className="empty-state">
        <FileCode2 size={28} strokeWidth={1.4} className="muted" />
        <p>Select a file to inspect its changes.</p>
      </div>
    );
  }

  if (diff.isBinary) {
    return (
      <div className="empty-state">
        <FileCode2 size={28} strokeWidth={1.4} className="muted" />
        <h3>Binary file</h3>
        <p>{diff.filePath} cannot be displayed as a text diff.</p>
      </div>
    );
  }

  const renderHunkBody = (hunk: DiffHunk) => {
    if (mode === 'unified') {
      return hunk.lines.map((line, i) => (
        <div key={i} className={`diff-line ${line.kind}`}>
          <span className="diff-gutter">{line.oldLineNo ?? ''}</span>
          <span className="diff-gutter">{line.newLineNo ?? ''}</span>
          <span className="diff-marker">
            {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
          </span>
          <span className="diff-code">
            <HighlightedCode line={line.content} filePath={diff.filePath} />
          </span>
        </div>
      ));
    }

    const pairs = buildSplitPairs(hunk.lines);
    return pairs.map((pair, i) => (
      <div key={i} className="diff-split-row">
        <div className={`diff-split-cell ${pair.left ? pair.left.kind : 'empty'}`}>
          <span className="diff-gutter">{pair.left?.oldLineNo ?? ''}</span>
          <span className="diff-code">
            {pair.left && <HighlightedCode line={pair.left.content} filePath={diff.filePath} />}
          </span>
        </div>
        <div className={`diff-split-cell ${pair.right ? pair.right.kind : 'empty'}`}>
          <span className="diff-gutter">{pair.right?.newLineNo ?? ''}</span>
          <span className="diff-code">
            {pair.right && <HighlightedCode line={pair.right.content} filePath={diff.filePath} />}
          </span>
        </div>
      </div>
    ));
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div className="diff-toolbar">
        <span className="mono truncate" style={{ fontSize: 12, fontWeight: 560 }}>
          {title ?? diff.filePath}
        </span>
        <div className="segmented">
          <button
            type="button"
            className={mode === 'unified' ? 'active' : ''}
            onClick={() => setMode('unified')}
          >
            <Rows3 size={12} /> Unified
          </button>
          <button
            type="button"
            className={mode === 'split' ? 'active' : ''}
            onClick={() => setMode('split')}
          >
            <Columns2 size={12} /> Split
          </button>
        </div>
      </div>

      <div className="diff-scroll">
        {diff.hunks.length === 0 ? (
          <div className="empty-state">
            <p>No textual changes in this file.</p>
          </div>
        ) : (
          diff.hunks.map((hunk) => (
            <section key={hunk.index} className="diff-hunk">
              <div className="diff-hunk-header">
                <span className="mono truncate">{hunk.header}</span>
                {onHunkAction && (
                  <div className="row" style={{ gap: 4 }}>
                    {staged ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onHunkAction(hunk.index, 'unstage')}
                      >
                        <Minus size={11} /> Unstage hunk
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => onHunkAction(hunk.index, 'discard')}
                        >
                          <Undo2 size={11} /> Discard
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-success"
                          onClick={() => onHunkAction(hunk.index, 'stage')}
                        >
                          <Plus size={11} /> Stage hunk
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {renderHunkBody(hunk)}
            </section>
          ))
        )}
      </div>
    </div>
  );
}
