import { create } from "zustand";
import { getExecution, listRecentExecutions, type Execution, type OutputLine } from "../api/executions";
import { realtimeClient } from "./connectionState";

/** Same cap as the backend's ring buffer, so the retained output is identical on both sides. */
export const OUTPUT_LINE_CAP = 5_000;
/** Output is kept for this many executions at most; the oldest are dropped first. */
export const MAX_TRACKED_OUTPUTS = 50;

/** Merges lines by seq (live and fetched lines can overlap), keeping only the newest `cap`. */
export function mergeLines(existing: OutputLine[], incoming: OutputLine[], cap = OUTPUT_LINE_CAP): OutputLine[] {
  const lastSeq = existing.length > 0 ? existing[existing.length - 1].seq : 0;
  // Common case: live lines arriving in order after everything already held.
  if (incoming.every((line, i) => line.seq > (i === 0 ? lastSeq : incoming[i - 1].seq))) {
    const appended = existing.concat(incoming);
    return appended.length > cap ? appended.slice(appended.length - cap) : appended;
  }
  const bySeq = new Map<number, OutputLine>();
  for (const line of existing) bySeq.set(line.seq, line);
  for (const line of incoming) bySeq.set(line.seq, line);
  const merged = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  return merged.length > cap ? merged.slice(merged.length - cap) : merged;
}

interface ExecutionsState {
  executions: Record<number, Execution>;
  lines: Record<number, OutputLine[]>;
  truncated: Record<number, boolean>;
  upsertExecution: (execution: Execution) => void;
  appendLines: (executionId: number, lines: OutputLine[]) => void;
  /** Fetches the persisted state and output, merging with anything already received live. */
  loadExecution: (executionId: number) => Promise<void>;
}

export const useExecutions = create<ExecutionsState>((set) => ({
  executions: {},
  lines: {},
  truncated: {},
  upsertExecution: (execution) =>
    set((state) => ({ executions: { ...state.executions, [execution.id]: execution } })),
  appendLines: (executionId, incoming) =>
    set((state) => {
      const lines = { ...state.lines, [executionId]: mergeLines(state.lines[executionId] ?? [], incoming) };
      const tracked = Object.keys(lines).map(Number).sort((a, b) => a - b);
      for (const id of tracked.slice(0, Math.max(0, tracked.length - MAX_TRACKED_OUTPUTS))) delete lines[id];
      return { lines };
    }),
  loadExecution: async (executionId) => {
    const { output, outputTruncated, ...execution } = await getExecution(executionId);
    useExecutions.getState().upsertExecution(execution);
    useExecutions.getState().appendLines(executionId, output);
    set((state) => ({ truncated: { ...state.truncated, [executionId]: outputTruncated } }));
  },
}));

type StateEvent = Execution & { type: "execution.state"; executionId: number };
type OutputEvent = OutputLine & { type: "execution.output"; executionId: number };

realtimeClient.subscribe<StateEvent>("execution.state", ({ type: _type, executionId: _id, ...execution }) => {
  useExecutions.getState().upsertExecution(execution);
});

// State events missed while disconnected — or sent before this page loaded — are
// recovered by re-reading recent executions after every (re)connect.
realtimeClient.onConnected(() => {
  listRecentExecutions(100)
    .then((list) => {
      const executions = { ...useExecutions.getState().executions };
      for (const { actionName: _a, projectId: _p, projectName: _n, requiresConfirmation: _c, ...execution } of list) {
        executions[execution.id] = execution;
      }
      useExecutions.setState({ executions });
    })
    .catch(() => {
      // Backend unreachable mid-reconnect; the next connect retries.
    });
});

// Output can arrive thousands of lines per second; applying it to the store once
// per batch window instead of per line keeps the UI responsive under heavy output.
const OUTPUT_BATCH_MS = 50;
const pendingLines = new Map<number, OutputLine[]>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function flushPendingOutput(): void {
  flushTimer = null;
  const batches = [...pendingLines.entries()];
  pendingLines.clear();
  for (const [executionId, lines] of batches) useExecutions.getState().appendLines(executionId, lines);
}

realtimeClient.subscribe<OutputEvent>("execution.output", ({ executionId, seq, stream, text }) => {
  const batch = pendingLines.get(executionId);
  if (batch) batch.push({ seq, stream, text });
  else pendingLines.set(executionId, [{ seq, stream, text }]);
  flushTimer ??= setTimeout(flushPendingOutput, OUTPUT_BATCH_MS);
});
