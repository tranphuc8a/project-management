-- Port associations (configuration) and registered managed processes (runtime identity).
-- Observed port ownership is never stored: it is read live from the operating system.

CREATE TABLE port_bindings (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  action_id TEXT REFERENCES actions(id) ON DELETE CASCADE,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- One binding per (project, action-or-project-wide, port).
CREATE UNIQUE INDEX port_bindings_unique ON port_bindings(project_id, ifnull(action_id, ''), port);
CREATE INDEX port_bindings_port ON port_bindings(port);
CREATE INDEX port_bindings_action ON port_bindings(action_id);

-- Identity of every OS process the portal started, written at spawn and closed at exit.
-- A row still `running` after a backend restart is re-verified against the live process:
-- identity matches -> orphan; gone or pid reused -> lost. No foreign keys: history outlives
-- project/execution records.
CREATE TABLE managed_processes (
  id TEXT PRIMARY KEY NOT NULL,
  execution_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  action_id TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  pid INTEGER NOT NULL,
  start_ticks INTEGER,
  started_at INTEGER NOT NULL,
  command_hash TEXT NOT NULL,
  command_json TEXT NOT NULL CHECK (json_valid(command_json)),
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'exited', 'lost')),
  lost_reason TEXT,
  ended_at INTEGER
) STRICT;

CREATE INDEX managed_processes_state ON managed_processes(state);
CREATE INDEX managed_processes_execution ON managed_processes(execution_id);
