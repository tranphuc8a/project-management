-- Manual rollback of 0012-workspace-dag.sql. NOT loaded automatically (`loadMigrations` reads
-- only the files directly inside `migrations/`).
--
-- WHAT IS LOST: edge conditions, node label/timeout/retry/onError/enabled/canvas position, the
-- workspace settings (max concurrency, failure policy), the graph revision and every stored run
-- (workspace_runs, workspace_run_nodes, workspace_run_attempts). Workspaces, members,
-- dependencies, projects, actions and executions are untouched, and workspaces behave as they
-- did before 0012. Copy the database file first; the application does not back it up for you.
--
-- Run it in one transaction, with the application stopped:
--   BEGIN IMMEDIATE; <this file>; COMMIT;
-- The last statement lets the migration be applied again on the next start.

DROP TABLE workspace_run_attempts;
DROP TABLE workspace_run_nodes;
DROP TABLE workspace_runs;

ALTER TABLE workspaces DROP COLUMN graph_revision;
ALTER TABLE workspaces DROP COLUMN failure_policy;
ALTER TABLE workspaces DROP COLUMN max_concurrency;

ALTER TABLE workspace_members DROP COLUMN pos_y;
ALTER TABLE workspace_members DROP COLUMN pos_x;
ALTER TABLE workspace_members DROP COLUMN enabled;
ALTER TABLE workspace_members DROP COLUMN on_error;
ALTER TABLE workspace_members DROP COLUMN retry_json;
ALTER TABLE workspace_members DROP COLUMN timeout_ms;
ALTER TABLE workspace_members DROP COLUMN label;

ALTER TABLE workspace_dependencies DROP COLUMN condition;

DELETE FROM schema_migrations WHERE name = '0012-workspace-dag.sql';
