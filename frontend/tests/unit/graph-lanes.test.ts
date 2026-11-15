import { describe, expect, it } from "vitest";
import { layoutGraph } from "../../src/lib/graph-lanes";

const c = (sha: string, ...parents: string[]) => ({ sha, parents });

describe("layoutGraph", () => {
  it("keeps a straight history in one column", () => {
    const { rows } = layoutGraph([c("c3", "c2"), c("c2", "c1"), c("c1")]);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0].segments).toEqual([{ from: null, to: 0 }]);
    expect(rows[1].segments).toEqual([
      { from: 0, to: null },
      { from: null, to: 0 },
    ]);
    expect(rows[2].segments).toEqual([{ from: 0, to: null }]);
  });

  it("opens a column for a merge's second parent and closes it where the branches meet", () => {
    // m merges b into a; both a and b come from base.
    const { rows } = layoutGraph([c("m", "a", "b"), c("a", "base"), c("b", "base"), c("base")]);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 1, 0]);
    expect(rows[0].segments).toEqual([
      { from: null, to: 0 },
      { from: null, to: 1 },
    ]);
    // b's column passes a's row, then both lead into base.
    expect(rows[1].segments).toContainEqual({ from: 1, to: 1 });
    expect(rows[3].segments).toEqual([
      { from: 0, to: null },
      { from: 1, to: null },
    ]);
    expect(Math.max(...rows.map((r) => r.width))).toBe(2);
  });

  it("puts a second branch tip in its own column and handles an octopus merge", () => {
    const tips = layoutGraph([c("t1", "x"), c("t2", "x"), c("x")]);
    expect(tips.rows.map((r) => r.lane)).toEqual([0, 1, 0]);

    const octopus = layoutGraph([c("o", "p1", "p2", "p3"), c("p1"), c("p2"), c("p3")]);
    expect(octopus.rows[0].segments.filter((s) => s.from === null).map((s) => s.to)).toEqual([0, 1, 2]);
    expect(octopus.rows.slice(1).map((r) => r.lane)).toEqual([0, 1, 2]);
  });

  it("continues across pages from the previous page's state", () => {
    const all = [c("m", "a", "b"), c("a", "base"), c("b", "base"), c("base")];
    const whole = layoutGraph(all).rows;
    const first = layoutGraph(all.slice(0, 2));
    const second = layoutGraph(all.slice(2), first.state);
    expect([...first.rows, ...second.rows]).toEqual(whole);
  });
});
