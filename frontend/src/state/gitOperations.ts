import { create } from "zustand";
import type { GitOperation } from "../api/git";
import { realtimeClient } from "./connectionState";

const KEPT_OPERATIONS = 50;
const OUTPUT_CHARS = 200_000;

interface GitOperationsState {
  operations: Record<string, GitOperation>;
}

/** Git operations as their `git.operation` / `git.output` events report them (contracts/git-api.md). */
export const useGitOperations = create<GitOperationsState>(() => ({ operations: {} }));

export function receiveGitOperation(operation: GitOperation): void {
  useGitOperations.setState((state) => {
    const previous = state.operations[operation.id];
    // While running, the streamed output is newer than the snapshot in the event.
    const output = operation.state === "running" && previous ? previous.output : operation.output;
    const operations = { ...state.operations, [operation.id]: { ...operation, output } };
    const ids = Object.keys(operations);
    for (const id of ids.slice(0, Math.max(0, ids.length - KEPT_OPERATIONS))) delete operations[id];
    return { operations };
  });
}

export function receiveGitOutput(operationId: string, text: string): void {
  useGitOperations.setState((state) => {
    const operation = state.operations[operationId];
    if (!operation) return state;
    const output = (operation.output + text).slice(-OUTPUT_CHARS);
    return { operations: { ...state.operations, [operationId]: { ...operation, output } } };
  });
}

/** Git rewrites its progress lines with carriage returns; keep what a terminal would show. */
export function visibleOutput(output: string): string {
  return output
    .split("\n")
    .map((line) => line.split("\r").filter(Boolean).pop() ?? "")
    .join("\n")
    .trim();
}

realtimeClient.subscribe<{ type: string; operation: GitOperation }>("git.operation", ({ operation }) =>
  receiveGitOperation(operation),
);
realtimeClient.subscribe<{ type: string; operationId: string; text: string }>("git.output", ({ operationId, text }) =>
  receiveGitOutput(operationId, text),
);
