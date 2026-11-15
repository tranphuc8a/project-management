import type { ExecutionRepository } from "./repository.js";

/**
 * Runs once at startup (FR-012). Any execution still marked active was being
 * driven by a previous backend process whose in-memory handles and queue are
 * gone, so it can never progress — it is marked failed rather than left
 * "running" forever.
 *
 * The recorded PID is deliberately NOT killed: after a restart the OS may have
 * reused it for an unrelated process, and this application never terminates a
 * process it cannot prove it owns (Constitution I).
 */
export function reconcileInterruptedExecutions(executions: ExecutionRepository): number {
  const stale = executions.listActive();
  const endedAt = new Date().toISOString();
  for (const execution of stale) {
    const detail =
      execution.state === "running" || execution.state === "starting"
        ? `its process${execution.pid ? ` (PID ${execution.pid})` : ""} is no longer tracked and may still be running`
        : "it never started";
    executions.appendOutput(
      execution.id,
      "stderr",
      `[portal] Interrupted: the backend stopped while this execution was ${execution.state}; ${detail}.`,
    );
    executions.update(execution.id, { state: "failed", pid: null, endedAt });
    executions.forgetSeq(execution.id);
  }
  return stale.length;
}
