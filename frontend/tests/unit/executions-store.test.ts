import { beforeEach, describe, expect, it } from "vitest";
import { mergeLines, MAX_TRACKED_OUTPUTS, useExecutions } from "../../src/state/executions";
import type { OutputLine } from "../../src/api/executions";

const line = (seq: number, text = `line ${seq}`): OutputLine => ({ seq, stream: "stdout", text });

describe("mergeLines", () => {
  it("appends in-order live lines", () => {
    expect(mergeLines([line(1)], [line(2), line(3)]).map((l) => l.seq)).toEqual([1, 2, 3]);
  });

  it("keeps only the newest lines once over the cap, dropping the oldest first", () => {
    const merged = mergeLines([line(1), line(2)], [line(3), line(4)], 3);
    expect(merged.map((l) => l.seq)).toEqual([2, 3, 4]);
  });

  it("merges fetched history arriving after live lines, without duplicates", () => {
    const live = [line(4), line(5)];
    const fetched = [line(1), line(2), line(3), line(4)];
    expect(mergeLines(live, fetched).map((l) => l.seq)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("executions store", () => {
  beforeEach(() => useExecutions.setState({ executions: {}, lines: {}, truncated: {} }));

  it("upserts execution state", () => {
    const base = {
      id: 7,
      actionId: 1,
      parentExecutionId: null,
      retryOfExecutionId: null,
      attemptNumber: 1,
      pid: null,
      exitCode: null,
      queuedAt: null,
      startedAt: null,
      endedAt: null,
      cancelRequested: false,
    };
    useExecutions.getState().upsertExecution({ ...base, state: "running" });
    useExecutions.getState().upsertExecution({ ...base, state: "succeeded", exitCode: 0 });
    expect(useExecutions.getState().executions[7]).toMatchObject({ state: "succeeded", exitCode: 0 });
  });

  it("bounds how many executions it keeps output for, dropping the oldest", () => {
    for (let id = 1; id <= MAX_TRACKED_OUTPUTS + 5; id++) {
      useExecutions.getState().appendLines(id, [line(1)]);
    }
    const tracked = Object.keys(useExecutions.getState().lines).map(Number);
    expect(tracked).toHaveLength(MAX_TRACKED_OUTPUTS);
    expect(Math.min(...tracked)).toBe(6);
  });
});
