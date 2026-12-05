-- Event history, in-app notifications, per-project notification preferences and retained metrics.
-- Events carry no foreign keys (to projects, executions or workspaces): history must outlive the
-- records it describes. Events never hold secret values.
-- A notification is an event that passed the notification preferences (`notified = 1`); events
-- recorded while notifications were switched off stay in the history but are not notifications.

CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'error')),
  type TEXT NOT NULL CHECK (length(trim(type)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  body TEXT NOT NULL DEFAULT '',
  project_id TEXT,
  execution_id TEXT,
  workspace_id TEXT,
  -- Suppresses duplicates: at most one event per key (NULL = never deduplicated).
  dedupe_key TEXT,
  data_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json)),
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0, 1)),
  -- The portal asked for a desktop notification (the user opted in); never implies delivery.
  browser_requested INTEGER NOT NULL DEFAULT 0 CHECK (browser_requested IN (0, 1)),
  -- Last permission the browser reported for this notification; NULL until the client reports.
  browser_permission TEXT CHECK (
    browser_permission IS NULL OR browser_permission IN ('granted', 'denied', 'default', 'unsupported')
  ),
  -- Where the notification was actually shown; 'browser' only after the client confirmed it.
  delivered_via TEXT NOT NULL DEFAULT 'in-app' CHECK (delivered_via IN ('in-app', 'browser')),
  created_at INTEGER NOT NULL,
  read_at INTEGER
) STRICT;

CREATE UNIQUE INDEX events_dedupe_key ON events(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX events_created ON events(created_at DESC);
CREATE INDEX events_unread ON events(read_at, notified, severity);
CREATE INDEX events_project ON events(project_id, created_at DESC);
CREATE INDEX events_execution ON events(execution_id);

-- project_id NULL is the global default; a project row overrides it.
CREATE TABLE notification_preferences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  min_severity TEXT NOT NULL DEFAULT 'info' CHECK (min_severity IN ('info', 'warning', 'error')),
  -- Opt in to desktop notifications while the portal is open (the browser still has to grant it).
  browser INTEGER NOT NULL DEFAULT 0 CHECK (browser IN (0, 1)),
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX notification_preferences_scope ON notification_preferences(COALESCE(project_id, ''));

CREATE TABLE metrics_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
  value REAL NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(labels_json))
) STRICT;

CREATE INDEX metrics_samples_kind_ts ON metrics_samples(kind, ts);
CREATE INDEX metrics_samples_ts ON metrics_samples(ts);
