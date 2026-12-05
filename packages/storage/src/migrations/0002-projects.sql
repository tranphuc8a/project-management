CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  repo_path TEXT NOT NULL,
  project_type TEXT,
  language TEXT,
  framework TEXT,
  working_dir TEXT NOT NULL,
  default_port INTEGER CHECK (default_port IS NULL OR default_port BETWEEN 1 AND 65535),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX projects_repo_path_unique ON projects(repo_path);
CREATE INDEX projects_name ON projects(name COLLATE NOCASE);

CREATE TABLE project_modules (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  default_port INTEGER CHECK (default_port IS NULL OR default_port BETWEEN 1 AND 65535),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, path)
) STRICT;

CREATE INDEX project_modules_project_id ON project_modules(project_id);

CREATE TABLE actions (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module_id TEXT REFERENCES project_modules(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  executable TEXT NOT NULL CHECK (length(trim(executable)) > 0),
  args_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(args_json)),
  use_shell INTEGER NOT NULL DEFAULT 0 CHECK (use_shell IN (0, 1)),
  working_dir TEXT NOT NULL,
  env_overrides_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(env_overrides_json)),
  port INTEGER CHECK (port IS NULL OR port BETWEEN 1 AND 65535),
  timeout_ms INTEGER,
  exec_mode TEXT NOT NULL DEFAULT 'oneshot',
  pre_action_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pre_action_ids_json)),
  post_action_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(post_action_ids_json)),
  success_conditions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(success_conditions_json)),
  failure_conditions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(failure_conditions_json)),
  retry_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(retry_json)),
  output_dest TEXT NOT NULL DEFAULT 'panel',
  confirm INTEGER NOT NULL DEFAULT 0 CHECK (confirm IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX actions_project_order ON actions(project_id, sort_order);
