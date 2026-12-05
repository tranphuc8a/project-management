-- Workspace DAG (docs/design/15-workspace-dag.md): edge conditions, per-node policy, workspace
-- settings, graph revision and persistent runs.
--
-- Additive only: every new column has a default that reproduces the behaviour from before this
-- migration (edges `on_ready`, no retry/timeout of its own, `onError` fail, enabled, unlimited
-- concurrency, `continue` failure policy), and no existing row is rewritten. To undo, run
-- `rollback/0012-down.sql` by hand (see that file for what is lost).

ALTER TABLE workspace_dependencies ADD COLUMN condition TEXT NOT NULL DEFAULT 'on_ready'
  CHECK (condition IN ('on_ready', 'on_success', 'on_complete', 'on_failure'));

ALTER TABLE workspace_members ADD COLUMN label TEXT;
ALTER TABLE workspace_members ADD COLUMN timeout_ms INTEGER;
ALTER TABLE workspace_members ADD COLUMN retry_json TEXT
  CHECK (retry_json IS NULL OR json_valid(retry_json));
ALTER TABLE workspace_members ADD COLUMN on_error TEXT NOT NULL DEFAULT 'fail'
  CHECK (on_error IN ('fail', 'continue'));
ALTER TABLE workspace_members ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1
  CHECK (enabled IN (0, 1));
ALTER TABLE workspace_members ADD COLUMN pos_x REAL;
ALTER TABLE workspace_members ADD COLUMN pos_y REAL;

-- NULL = unlimited (the previous behaviour).
ALTER TABLE workspaces ADD COLUMN max_concurrency INTEGER;
ALTER TABLE workspaces ADD COLUMN failure_policy TEXT NOT NULL DEFAULT 'continue'
  CHECK (failure_policy IN ('continue', 'fail_fast'));
-- Raised by every change of members, dependencies or settings (optimistic locking of the editor).
ALTER TABLE workspaces ADD COLUMN graph_revision INTEGER NOT NULL DEFAULT 0;

-- Runs live in the database from now on (they used to be memory only). No foreign keys to
-- members, executions or actions: history must survive their deletion; deleting the workspace
-- deletes its runs (executions themselves stay, as before).
CREATE TABLE workspace_runs (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  operation TEXT NOT NULL CHECK (operation IN ('start', 'stop')),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'partial', 'failed', 'cancelled')),
  scope_json TEXT CHECK (scope_json IS NULL OR json_valid(scope_json)),
  -- readiness / settleMs / readyTimeoutMs / maxConcurrency / failurePolicy of this run.
  options_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options_json)),
  -- Snapshot of members (policy, no environment override values) and edges at the start.
  graph_json TEXT NOT NULL CHECK (json_valid(graph_json)),
  graph_revision INTEGER NOT NULL DEFAULT 0,
  -- The run this one continues ("retry from the failed nodes"); no foreign key (history).
  resume_of TEXT,
  trigger TEXT NOT NULL DEFAULT 'manual',
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;

CREATE INDEX workspace_runs_workspace ON workspace_runs(workspace_id, started_at DESC);
CREATE INDEX workspace_runs_status ON workspace_runs(status);

CREATE TABLE workspace_run_nodes (
  run_id TEXT NOT NULL REFERENCES workspace_runs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  state TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts >= 1),
  execution_id TEXT,
  blocked_by_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(blocked_by_json)),
  reason TEXT,
  reason_code TEXT,
  reason_params_json TEXT CHECK (reason_params_json IS NULL OR json_valid(reason_params_json)),
  tolerated INTEGER NOT NULL DEFAULT 0 CHECK (tolerated IN (0, 1)),
  -- 1 when a person set the outcome (mark_success, skip).
  overridden INTEGER NOT NULL DEFAULT 0 CHECK (overridden IN (0, 1)),
  next_retry_at INTEGER,
  started_at INTEGER,
  ended_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, member_id)
) STRICT;

CREATE TABLE workspace_run_attempts (
  run_id TEXT NOT NULL REFERENCES workspace_runs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  execution_id TEXT,
  state TEXT NOT NULL,
  exit_code INTEGER,
  reason_code TEXT,
  started_at INTEGER,
  ended_at INTEGER,
  PRIMARY KEY (run_id, member_id, attempt)
) STRICT;
