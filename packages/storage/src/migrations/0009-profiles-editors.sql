-- Application profiles (UI/preferences, exactly one active) and external editor definitions.
-- Both are configuration: they are exported, backed up and restored with the rest of the
-- portal configuration. Availability of an editor is derived runtime state (last probe).

CREATE TABLE app_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- Theme, density, language, default workspace/editor, terminal defaults, shortcuts, ...
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX app_profiles_name ON app_profiles(name COLLATE NOCASE);
-- At most one active profile; switching deactivates the previous one in the same transaction.
CREATE UNIQUE INDEX app_profiles_single_active ON app_profiles(is_active) WHERE is_active = 1;

CREATE TABLE external_editors (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  executable TEXT NOT NULL CHECK (length(trim(executable)) > 0),
  -- Argument template, one entry per argument; "{file}" and "{line}" are substituted. Never a shell line.
  args_template_json TEXT NOT NULL DEFAULT '["{file}"]' CHECK (json_valid(args_template_json)),
  -- Result of the last availability probe; NULL = never checked.
  available INTEGER CHECK (available IS NULL OR available IN (0, 1)),
  unavailable_reason TEXT,
  available_checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX external_editors_name ON external_editors(name COLLATE NOCASE);
