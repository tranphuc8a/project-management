-- Workspaces: named groups of projects started and stopped together, in dependency order.
-- Deleting a workspace removes only its membership and dependency rows; projects, actions and
-- execution history (which has no foreign key to workspaces) are untouched.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  shared_env_profile_id TEXT REFERENCES env_profiles(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX workspaces_name_unique ON workspaces(name COLLATE NOCASE);

-- A member is one runnable unit of the workspace: a project plus the 'run' action that starts it.
CREATE TABLE workspace_members (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- NULL until the user picks the action that starts this member; such a member is "not ready".
  action_id TEXT REFERENCES actions(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'service',
  -- When dependents may start: 'running' (a service that stays up) or 'succeeded' (a one-shot step).
  readiness TEXT NOT NULL DEFAULT 'running' CHECK (readiness IN ('running', 'succeeded')),
  env_override_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(env_override_json)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Target of the composite foreign keys below: forces both ends of a dependency into one workspace.
  UNIQUE (id, workspace_id)
) STRICT;

CREATE INDEX workspace_members_workspace ON workspace_members(workspace_id, sort_order);
CREATE INDEX workspace_members_project ON workspace_members(project_id);
-- The same action cannot be a member twice; members without an action are placeholders and may repeat.
CREATE UNIQUE INDEX workspace_members_target
  ON workspace_members(workspace_id, action_id) WHERE action_id IS NOT NULL;

CREATE TABLE workspace_dependencies (
  workspace_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  depends_on_member_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, member_id, depends_on_member_id),
  FOREIGN KEY (member_id, workspace_id)
    REFERENCES workspace_members(id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (depends_on_member_id, workspace_id)
    REFERENCES workspace_members(id, workspace_id) ON DELETE CASCADE,
  CHECK (member_id <> depends_on_member_id)
) STRICT;

CREATE INDEX workspace_dependencies_target ON workspace_dependencies(depends_on_member_id);

-- Scoped environment profiles die with the workspace they belong to.
CREATE TRIGGER env_profiles_cleanup_workspace AFTER DELETE ON workspaces
BEGIN
  DELETE FROM env_profiles WHERE scope = 'workspace' AND scope_id = old.id;
END;
