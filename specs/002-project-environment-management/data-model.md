# Phase 1 (of this feature) Design: Data Model

All five tables below live in the same `node:sqlite` database file Phase 1 created
(`app_configuration`'s file), added via `backend/src/config/migrations.ts` — an additive-only
migration runner that creates each table with `CREATE TABLE IF NOT EXISTS` and adds the one new
`app_configuration` column with a guarded `ALTER TABLE`, so a Phase 1 database upgrades in place.

## `projects`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `name` | TEXT | NOT NULL, UNIQUE | FR-001, FR-002 |
| `description` | TEXT | NULL | FR-001 |
| `repository_path` | TEXT | NULL | FR-001 |
| `git_remote_url` | TEXT | NULL | FR-001, FR-008 |
| `default_branch` | TEXT | NULL | FR-001, FR-008 |
| `project_type` | TEXT | NULL (e.g. `java-maven`, `dotnet`, `node`, `python`, `go`, `rust`, `docker`, `unknown`) | FR-001, FR-006 |
| `language` | TEXT | NULL | FR-001 |
| `framework` | TEXT | NULL | FR-001 |
| `working_directory` | TEXT | NULL | FR-001 |
| `default_port` | INTEGER | NULL, CHECK (`default_port` IS NULL OR (`default_port` BETWEEN 1 AND 65535)) | FR-001 |
| `default_environment_profile_id` | INTEGER | NULL, REFERENCES `environment_profiles(id)` ON DELETE SET NULL | FR-001, US3 active-profile, Edge Cases (deleting the active profile) |
| `default_build_command` | TEXT | NULL | FR-001 |
| `default_run_command` | TEXT | NULL | FR-001 |
| `icon` | TEXT | NULL (key into a small built-in icon set, validated against a fixed allow-list at the API layer) | FR-001 |
| `is_favorite` | INTEGER | NOT NULL DEFAULT 0 | FR-004 |
| `working_directory_missing` | INTEGER | NOT NULL DEFAULT 0, recomputed on each `GET /api/projects` (not a value the client writes) | FR-020 |
| `created_at` / `updated_at` | TEXT (ISO-8601) | NOT NULL | — |

**Validation rules**: `name` is required and unique (case-sensitive exact match is sufficient —
spec.md does not call for fuzzy/case-insensitive uniqueness). `default_port`, if present, must be
a valid TCP port number. `working_directory_missing` is never set directly by a client request; it
is derived by checking the path's existence each time projects are listed, so a directory that
disappears or reappears between loads is reflected automatically (FR-020, SC-007) without a
separate background watcher (out of scope for this phase).

## `project_tags`

| Column | Type | Constraints |
|---|---|---|
| `project_id` | INTEGER | NOT NULL, REFERENCES `projects(id)` ON DELETE CASCADE |
| `tag` | TEXT | NOT NULL |

PRIMARY KEY (`project_id`, `tag`). Maps to FR-001 (tags) and FR-003 (filter/group by tag).
Normalized into its own table (rather than a comma-joined string column) so the list of distinct
tags across all projects — needed for the filter UI — is a plain `SELECT DISTINCT tag`, not string
parsing.

## `environment_profiles`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `project_id` | INTEGER | NOT NULL, REFERENCES `projects(id)` ON DELETE CASCADE | FR-010, FR-019 |
| `name` | TEXT | NOT NULL | FR-010 |
| `kind` | TEXT | NOT NULL, CHECK (`kind` IN (`development`,`testing`,`staging`,`production`,`custom`)) | FR-010 |
| `created_at` / `updated_at` | TEXT (ISO-8601) | NOT NULL | — |

UNIQUE (`project_id`, `name`) — two profiles on the same project cannot share a name.
`ON DELETE CASCADE` from `projects` satisfies FR-019; the project's own
`default_environment_profile_id` pointing at a deleted profile is cleared by that column's
`ON DELETE SET NULL` (Edge Cases: deleting the active profile falls back to project defaults, it
does not block the deletion or silently activate another profile).

## `environment_variables`

Used for both an environment profile's variables **and** a project's default variables (the two
lower precedence tiers below "override", which is never persisted — see "Precedence resolution"),
distinguished by `scope` + exactly one of `profile_id`/`project_id` being set, so the
required/secret/masking logic (FR-012, FR-013) is written once, not duplicated across two tables.

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `scope` | TEXT | NOT NULL, CHECK (`scope` IN (`profile`,`project_default`)) | FR-011 |
| `profile_id` | INTEGER | NULL, REFERENCES `environment_profiles(id)` ON DELETE CASCADE; NOT NULL iff `scope = 'profile'` | FR-010 |
| `project_id` | INTEGER | NULL, REFERENCES `projects(id)` ON DELETE CASCADE; NOT NULL iff `scope = 'project_default'` | FR-011 |
| `key` | TEXT | NOT NULL | FR-011 |
| `value` | TEXT | NOT NULL | FR-011 |
| `is_required` | INTEGER | NOT NULL DEFAULT 0 | FR-012 |
| `is_secret` | INTEGER | NOT NULL DEFAULT 0 | FR-013 |

The "exactly one of `profile_id`/`project_id` set, matching `scope`" rule is enforced by a `CHECK`
constraint in SQLite itself (`(scope='profile' AND profile_id IS NOT NULL AND project_id IS NULL)
OR (scope='project_default' AND project_id IS NOT NULL AND profile_id IS NULL)`), **and** by a
repository-layer check before the insert/update so the error the API returns is a clear `400`,
not a raw SQLite constraint-violation message.

UNIQUE (`scope`, `profile_id`, `project_id`, `key`) so the same key cannot be defined twice within
the same profile or the same project's defaults.

**System environment** (the lowest precedence tier) is never stored — it is read live from
`process.env` at resolution time (see Resolution below), since it is the actual OS environment the
backend process runs under, not application data.

**Override** (the highest precedence tier) is likewise never persisted in this phase — it exists
only as an optional parameter on the resolve endpoint, previewing what Phase 3's Action
configuration (its own, later, "environment variable overrides" field) will eventually supply.
Storing a persisted "override" entity now, with nothing yet able to create one for real, would be
exactly the speculative scaffolding Constitution II/the session's operating principles warn
against.

## `terminal_profiles`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `name` | TEXT | NOT NULL, UNIQUE | FR-016 |
| `shell` | TEXT | NOT NULL, CHECK (`shell` IN `windows-cmd`,`powershell`,`powershell7`,`git-bash`,`wsl-ubuntu`,`linux-bash`,`zsh`,`fish`,`docker-exec`,`ssh-remote`) | FR-016, FR-017 |
| `executable` | TEXT | NULL (override of the shell's default executable) | FR-016 |
| `arguments_json` | TEXT | NOT NULL DEFAULT `'[]'` (JSON array of strings) | FR-016 |
| `working_directory` | TEXT | NULL | FR-016 |
| `env_vars_json` | TEXT | NOT NULL DEFAULT `'{}'` (JSON object, flat string→string) | FR-016 |
| `startup_command` | TEXT | NULL | FR-016 |
| `font_family` | TEXT | NULL | FR-016 |
| `font_size` | INTEGER | NULL | FR-016 |
| `theme` | TEXT | NULL | FR-016 |
| `project_id` | INTEGER | NULL, REFERENCES `projects(id)` ON DELETE CASCADE | FR-016, FR-019 |
| `created_at` / `updated_at` | TEXT (ISO-8601) | NOT NULL | — |

`arguments_json`/`env_vars_json` are stored as JSON text rather than normalized child tables:
unlike `environment_variables`, these are never individually queried, filtered, or flagged
required/secret — they are edited and read back as one whole list/object per profile, so a join
table would add a layer with no corresponding requirement. `shellAvailable` (FR-017) is **not** a
stored column: it is computed at read time via the host abstraction's `ShellDetector
.isShellAvailable(shell)` (see contracts/terminal-profiles-api.md), since "available" is a fact
about the current machine, not about the profile itself, and can change between one request and
the next (e.g., the developer installs the missing shell).

## `app_configuration` (Phase 1 table, additive migration)

One new nullable column: `default_terminal_profile_id INTEGER NULL REFERENCES
terminal_profiles(id) ON DELETE SET NULL`. Added via `ALTER TABLE app_configuration ADD COLUMN
...`, guarded by checking `PRAGMA table_info(app_configuration)` first so re-running the migration
against an already-migrated database is a no-op, not an error.

## Precedence resolution (FR-011, FR-012)

`GET /api/projects/:id/environment/resolve` computes, per key, the effective value by overlaying
four sources in order (later wins): `process.env` (system) → that project's `project_default`-scope
variables → the project's active profile's `profile`-scope variables (if any profile is active) →
an optional `overrides` object passed in the request (preview-only, never persisted). The response
lists every key that appears in any tier, with the effective value and which tier produced it, and
separately lists any `is_required` key from the active profile that resolves to "not present in
any tier at or below the profile" as `missingRequired`.
