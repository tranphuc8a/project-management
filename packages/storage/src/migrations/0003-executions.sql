-- Execution history. project_id/action_id deliberately have no foreign keys:
-- deleting a project or action record must preserve its historical executions.
CREATE TABLE executions (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL,
  action_id TEXT NOT NULL,
  action_name TEXT NOT NULL,
  rerun_of TEXT,
  state TEXT NOT NULL CHECK (
    state IN ('pending', 'queued', 'starting', 'running', 'succeeded', 'failed', 'cancelled', 'timed_out')
  ),
  attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts >= 1),
  exit_code INTEGER,
  signal TEXT,
  timeout_ms INTEGER,
  command_json TEXT NOT NULL CHECK (json_valid(command_json)),
  env_snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(env_snapshot_json)),
  queued_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  duration_ms INTEGER
);

CREATE INDEX executions_project_queued ON executions(project_id, queued_at DESC);
CREATE INDEX executions_state ON executions(state);

CREATE TABLE execution_attempts (
  execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  state TEXT NOT NULL,
  exit_code INTEGER,
  signal TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (execution_id, attempt)
);
