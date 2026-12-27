import { CommitEntry } from '../types/git';

export const LANE_COLORS = [
  '#3b82f6', // Steel Blue
  '#22c55e', // Emerald
  '#f59e0b', // Amber
  '#06b6d4', // Cyan
  '#f97316', // Orange
  '#14b8a6', // Teal
  '#60a5fa', // Sky Blue
  '#f43f5e', // Rose
];

export interface GraphSegment {
  fromCol: number;
  toCol: number;
  color: string;
  kind: 'top-in' | 'bottom-out';
}

export interface CommitGraphRow {
  sha: string;
  col: number;
  color: string;
  isMerge: boolean;
  segments: GraphSegment[];
  passThroughCols: Array<{ col: number; color: string }>;
  maxCols: number;
}

/**
 * Computes deterministic lane assignments and vertical/curved SVG segments
 * for a topologically ordered commit list (newest first).
 */
export function computeGraphLayout(commits: CommitEntry[]): CommitGraphRow[] {
  const activeLanes: Array<{ sha: string; color: string }> = [];
  const rows: CommitGraphRow[] = [];
  let colorCursor = 0;

  const nextColor = () => {
    const color = LANE_COLORS[colorCursor % LANE_COLORS.length];
    colorCursor += 1;
    return color;
  };

  for (const commit of commits) {
    // Find all lanes pointing at this commit
    const matchingIndices: number[] = [];
    activeLanes.forEach((lane, idx) => {
      if (lane.sha === commit.sha) matchingIndices.push(idx);
    });

    let col: number;
    let color: string;
    const segments: GraphSegment[] = [];

    if (matchingIndices.length === 0) {
      // New branch tip (HEAD / ref)
      col = activeLanes.length;
      color = nextColor();
      activeLanes.push({ sha: commit.sha, color });
    } else {
      col = matchingIndices[0];
      color = activeLanes[col].color;
      // Incoming vertical / merge edges from upper rows
      for (const idx of matchingIndices) {
        segments.push({
          fromCol: idx,
          toCol: col,
          color: activeLanes[idx].color,
          kind: 'top-in',
        });
      }
      // Remove duplicate lanes that converged on this commit (from highest index down)
      for (let i = matchingIndices.length - 1; i >= 1; i -= 1) {
        activeLanes.splice(matchingIndices[i], 1);
      }
    }

    // Track which lanes simply pass through behind this row
    const passThroughCols: Array<{ col: number; color: string }> = [];
    activeLanes.forEach((lane, idx) => {
      if (idx !== col) {
        passThroughCols.push({ col: idx, color: lane.color });
      }
    });

    const colsBefore = activeLanes.length;

    // Assign parents to lanes
    if (commit.parents.length === 0) {
      activeLanes.splice(col, 1);
    } else {
      const [firstParent, ...extraParents] = commit.parents;
      activeLanes[col] = { sha: firstParent, color };
      segments.push({
        fromCol: col,
        toCol: col,
        color,
        kind: 'bottom-out',
      });

      for (const parentSha of extraParents) {
        const existingIdx = activeLanes.findIndex((l) => l.sha === parentSha);
        if (existingIdx !== -1) {
          segments.push({
            fromCol: col,
            toCol: existingIdx,
            color: activeLanes[existingIdx].color,
            kind: 'bottom-out',
          });
        } else {
          const parentColor = nextColor();
          const newCol = activeLanes.length;
          activeLanes.push({ sha: parentSha, color: parentColor });
          segments.push({
            fromCol: col,
            toCol: newCol,
            color: parentColor,
            kind: 'bottom-out',
          });
        }
      }
    }

    const maxCols = Math.max(colsBefore, activeLanes.length, col + 1);
    rows.push({
      sha: commit.sha,
      col,
      color,
      isMerge: commit.parents.length > 1,
      segments,
      passThroughCols,
      maxCols,
    });
  }

  return rows;
}
