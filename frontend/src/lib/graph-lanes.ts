/**
 * Lane layout for a commit graph (spec.md US4): commits arrive newest first in
 * topological order (children before parents), page by page. Each row gets the
 * column of its commit and the line segments to draw within that row.
 */
export interface GraphCommit {
  sha: string;
  parents: string[];
}

export interface GraphSegment {
  /** Column at the top of the row (null: starts at the commit's dot). */
  from: number | null;
  /** Column at the bottom of the row (null: ends at the commit's dot). */
  to: number | null;
}

export interface GraphRow {
  sha: string;
  /** Column of this commit's dot. */
  lane: number;
  segments: GraphSegment[];
  /** Widest column used in this row, for sizing. */
  width: number;
}

/** What each column is waiting for after the last row: the commit it leads to, or null when free. */
export type GraphState = Array<string | null>;

export function layoutGraph(commits: GraphCommit[], previous: GraphState = []): { rows: GraphRow[]; state: GraphState } {
  const active: GraphState = [...previous];
  const rows: GraphRow[] = [];

  for (const commit of commits) {
    const before = [...active];
    let lane = active.indexOf(commit.sha);
    if (lane === -1) {
      // A branch tip nothing above led to: take the first free column.
      lane = active.indexOf(null);
      if (lane === -1) lane = active.length;
      active[lane] = commit.sha;
    }

    // Every column that led to this commit ends here.
    for (let i = 0; i < active.length; i++) if (i !== lane && active[i] === commit.sha) active[i] = null;

    const [first, ...others] = commit.parents;
    active[lane] = first ?? null;
    for (const parent of others) {
      if (active.includes(parent)) continue; // Joins a column that already leads there.
      const free = active.indexOf(null);
      if (free === -1) active.push(parent);
      else active[free] = parent;
    }
    while (active.length > 0 && active[active.length - 1] === null) active.pop();

    // Columns never move, so a line passing this row stays in its column.
    const segments: GraphSegment[] = [];
    before.forEach((sha, i) => {
      if (sha !== null) segments.push({ from: i, to: sha === commit.sha ? null : i });
    });
    for (const parent of commit.parents) {
      const column = active.indexOf(parent);
      if (column !== -1) segments.push({ from: null, to: column });
    }

    rows.push({
      sha: commit.sha,
      lane,
      segments,
      width: Math.max(lane + 1, before.length, active.length),
    });
  }
  return { rows, state: active };
}
