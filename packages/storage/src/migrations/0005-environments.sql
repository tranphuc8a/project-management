-- Environment profiles, their variables and the action <-> profile selection.
-- Secret values are stored encrypted by the application (AES-256-GCM); the database never sees
-- their plaintext. History and audit tables have no foreign keys: they outlive profiles.

CREATE TABLE env_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  kind TEXT NOT NULL DEFAULT 'custom',
  parent_id TEXT REFERENCES env_profiles(id) ON DELETE SET NULL,
  -- 'global' profiles are user-managed and named. Scoped profiles hold the variables of one
  -- project / workspace / action (at most one each) and may inherit from any profile.
  scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project', 'workspace', 'action')),
  scope_id TEXT,
  description TEXT NOT NULL DEFAULT '',
  env_files_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(env_files_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((scope = 'global') = (scope_id IS NULL)),
  CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;

CREATE UNIQUE INDEX env_profiles_scope_name ON env_profiles(scope, ifnull(scope_id, ''), name COLLATE NOCASE);
CREATE INDEX env_profiles_parent ON env_profiles(parent_id);

CREATE TABLE env_variables (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL REFERENCES env_profiles(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(trim(key)) > 0 AND instr(key, '=') = 0),
  -- NULL: placeholder without value. Secret rows hold ciphertext ("v1:..."), never plaintext.
  value TEXT,
  is_secret INTEGER NOT NULL DEFAULT 0 CHECK (is_secret IN (0, 1)),
  is_required INTEGER NOT NULL DEFAULT 0 CHECK (is_required IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (profile_id, key)
) STRICT;

-- The profile an action selects (layer "profile" of the precedence).
CREATE TABLE env_action_profiles (
  action_id TEXT PRIMARY KEY NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES env_profiles(id) ON DELETE CASCADE
) STRICT;

-- Scoped profiles die with the project / action they belong to.
CREATE TRIGGER env_profiles_cleanup_project AFTER DELETE ON projects
BEGIN
  DELETE FROM env_profiles WHERE scope = 'project' AND scope_id = old.id;
END;

CREATE TRIGGER env_profiles_cleanup_action AFTER DELETE ON actions
BEGIN
  DELETE FROM env_profiles WHERE scope = 'action' AND scope_id = old.id;
END;

-- Masked history of profile changes: snapshot_json never contains secret values.
CREATE TABLE env_profile_history (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  reason TEXT NOT NULL,
  changed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX env_profile_history_profile ON env_profile_history(profile_id, changed_at DESC);

-- Who looked at which secret and when. Deliberately has no value column.
CREATE TABLE env_secret_audit (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL,
  key TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('reveal', 'export')),
  actor TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
) STRICT;

CREATE INDEX env_secret_audit_profile ON env_secret_audit(profile_id, occurred_at DESC);
