-- Workflow definitions, their runs and per-node results.
-- Runs and node runs carry no foreign key to the definition (nor to executions, projects or
-- actions): history must survive deleting the workflow, and each run keeps a snapshot of the
-- definition it executed.

CREATE TABLE workflows (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  -- Context project for relative script working directories; no foreign key on purpose.
  project_id TEXT,
  is_template INTEGER NOT NULL DEFAULT 0 CHECK (is_template IN (0, 1)),
  definition_json TEXT NOT NULL CHECK (json_valid(definition_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX workflows_name ON workflows(name COLLATE NOCASE);

CREATE TABLE workflow_runs (
  id TEXT PRIMARY KEY NOT NULL,
  workflow_id TEXT NOT NULL,
  workflow_name TEXT NOT NULL,
  project_id TEXT,
  definition_json TEXT NOT NULL CHECK (json_valid(definition_json)),
  trigger TEXT NOT NULL DEFAULT 'manual',
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  error TEXT,
  queued_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER
) STRICT;

CREATE INDEX workflow_runs_workflow ON workflow_runs(workflow_id, queued_at DESC);
CREATE INDEX workflow_runs_state ON workflow_runs(state);

CREATE TABLE workflow_node_runs (
  run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('pending', 'running', 'succeeded', 'failed', 'skipped', 'cancelled', 'timed_out')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  exit_code INTEGER,
  -- Id of the execution of the last attempt (no foreign key: executions are history).
  execution_id TEXT,
  output TEXT NOT NULL DEFAULT '',
  error TEXT,
  reason TEXT,
  started_at INTEGER,
  ended_at INTEGER,
  PRIMARY KEY (run_id, node_id)
) STRICT;

CREATE INDEX workflow_node_runs_execution ON workflow_node_runs(execution_id);
