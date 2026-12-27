import { describe, expect, it } from 'vitest';
import { computeGraphLayout } from '../graphLayout';
import type { CommitEntry } from '../../types/git';

function mk(sha: string, parents: string[]): CommitEntry {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    parents,
    authorName: 'Dev',
    authorEmail: 'dev@example.com',
    timestamp: 1700000000,
    subject: sha,
    refs: [],
  };
}

describe('computeGraphLayout', () => {
  it('places linear commits in column 0 with single color', () => {
    const rows = computeGraphLayout([mk('c3', ['c2']), mk('c2', ['c1']), mk('c1', [])]);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(rows[0].color).toBe(rows[1].color);
    expect(rows[1].color).toBe(rows[2].color);
  });

  it('allocates distinct lane for merge second parent and converges cleanly', () => {
    const rows = computeGraphLayout([
      mk('merge', ['m1', 'f1']),
      mk('f1', ['base']),
      mk('m1', ['base']),
      mk('base', []),
    ]);
    expect(rows[0].isMerge).toBe(true);
    expect(rows[0].col).toBe(0);
    expect(rows[1].col).toBe(1);
    expect(rows[2].col).toBe(0);
    expect(rows[3].col).toBe(0);
    expect(rows[3].segments.filter((s) => s.kind === 'top-in').length).toBe(2);
  });
});
