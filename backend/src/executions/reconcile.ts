import type { ExecutionRepository } from "./repository.js";

/**
 * Runs once at startup (FR-012). Any execution still marked active was being
 * driven by a previous backend process whose in-memory handles and queue are
 * gone, so it can never progress — it is marked failed rather than left
 * "running" forever.
 *
 * The recorded PID is deliberately NOT killed: after a restart the OS may have
 * reused it for an unrelated process, and this application never terminates a
 * process it cannot prove it owns (Constitution I). Instead the execution is
 * flagged for the orphan check, which looks for its process by PID *and* start
 * time and lists it under Processes if it is still running (Phase 4, US2).
 */
export function reconcileInterruptedExecutions(executions: ExecutionRepository): number {
  const stale = executions.listActive();
  const endedAt = new Date().toISOString();
  for (const execution of stale) {
    const hadProcess = execution.processPid !== null;
    const detail = hadProcess
      ? `if its process (PID ${execution.processPid}) is still running, it is listed under Processes as orphaned`
      : "it never started";
    executions.appendOutput(
      execution.id,
      "stderr",
      `[portal] Interrupted: the backend stopped while this execution was ${execution.state}; ${detail}.`,
    );
    executions.update(execution.id, { state: "failed", pid: null, endedAt, orphanCheck: hadProcess });
    executions.forgetSeq(execution.id);
  }
  return stale.length;
}
