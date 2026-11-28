-- Terminal profiles (configuration) and metadata of terminal sessions.
--
-- A profile only says HOW to start a shell. It is exported and backed up with the rest of the
-- configuration, so `env_json` MUST NOT hold secrets (tokens, passwords): the service rejects
-- secret-looking variable names, and real secrets belong to the environment module.
--
-- A terminal session lives in the backend's memory together with its pseudo-terminal; the row here
-- is only metadata so that, after the backend restarted, the UI can say "this session could not
-- be recovered" (state 'lost') instead of silently forgetting it. A PTY is never re-adopted.

CREATE TABLE terminal_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  executable TEXT NOT NULL CHECK (length(trim(executable)) > 0),
  -- JSON array of strings, one entry per argument. Never a shell command line.
  args_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(args_json)),
  -- JSON object name -> value, applied on top of the inherited environment. No secrets.
  env_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(env_json)),
  -- Directory used when a session does not choose one; NULL = the project directory.
  cwd_default TEXT,
  -- Text typed into the shell right after it starts (for example "nvm use"); NULL = nothing.
  startup_command TEXT,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX terminal_profiles_name ON terminal_profiles(name COLLATE NOCASE);
CREATE UNIQUE INDEX terminal_profiles_single_default ON terminal_profiles(is_default) WHERE is_default = 1;

CREATE TABLE terminal_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT REFERENCES terminal_profiles(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  cwd TEXT NOT NULL,
  -- running: owned by the current backend. exited: the shell ended by itself. closed: the user
  -- closed it. lost: the backend that owned it is gone (the PTY could not be recovered).
  state TEXT NOT NULL CHECK (state IN ('running', 'exited', 'closed', 'lost')),
  exit_code INTEGER,
  exit_signal TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
) STRICT;

CREATE INDEX terminal_sessions_state ON terminal_sessions(state, created_at);
