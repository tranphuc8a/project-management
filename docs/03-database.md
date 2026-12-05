# 03 — Database Design (SQLite, `node:sqlite`, WAL, `PRAGMA foreign_keys=ON`)

Quy ước: PK `id TEXT` (ULID), `created_at/updated_at INTEGER` (epoch ms), JSON lưu `TEXT` (kiểm bằng Zod ở app). Migration: `storage/migrations/NNNN_name.sql`, bảng `schema_migrations`.

## Bảng chính

```sql
-- Cấu hình
projects(id, name, description, repo_path, git_remote_url, default_branch, project_type,
  language, framework, working_dir, default_port, default_env_id, build_cmd, run_cmd,
  tags_json, icon, favorite INT, pinned INT, archived INT, created_at, updated_at)
project_modules(id, project_id→projects CASCADE, name, path, kind, default_port)
actions(id, project_id→projects CASCADE NULL, module_id NULL, category, name, description,
  executable, args_json, use_shell INT, working_dir, env_profile_id NULL, env_overrides_json,
  port, timeout_ms, exec_mode, pre_action_ids_json, post_action_ids_json,
  success_conditions_json, failure_conditions_json, retry_json, output_dest, confirm INT,
  sort_order, created_at, updated_at)
env_profiles(id, name, kind, parent_id→env_profiles NULL, scope ('global'|'project'|'workspace'),
  scope_id NULL, working_dir, port_overrides_json, options_json /*jvm,node,dotnet,args*/,
  env_files_json, required_vars_json, created_at, updated_at)
env_vars(id, profile_id→env_profiles CASCADE, key, value, is_secret INT, UNIQUE(profile_id,key))
env_profile_history(id, profile_id, snapshot_json, changed_at, reason)
workspaces(id, name, description, shared_env_profile_id NULL, created_at, updated_at)
workspace_members(workspace_id→workspaces CASCADE, project_id→projects CASCADE,
  env_override_json, start_action_id NULL, readiness_json /*port|http|cmd, timeout*/,
  health_json, PRIMARY KEY(workspace_id, project_id))
workspace_deps(workspace_id, project_id, depends_on_project_id, PRIMARY KEY(all three))
terminal_profiles(id, name, executable, args_json, working_dir, env_json, startup_cmd,
  font_json, theme_id NULL, project_id NULL, kind, detected INT, created_at, updated_at)
ui_profiles(id, name, data_json /*default ws, layout, shortcuts, prefs*/, is_active INT)
workflows(id, name, description, definition_json /*nodes, edges, conditions*/, is_template INT,
  created_at, updated_at)
settings(key PRIMARY KEY, value_json)          -- app settings, retention, limits, external editors
external_editors(id, name, command, args_json)

-- Lịch sử
executions(id, action_id NULL, project_id NULL, workspace_id NULL, workflow_run_id NULL,
  parent_execution_id NULL, state, attempt, exit_code, signal, started_at, finished_at,
  duration_ms, command_snapshot_json, env_snapshot_json /*secret đã mask/hash*/, cwd, port,
  trigger ('manual'|'workflow'|'rerun'|'api'), log_path, log_bytes, error)
execution_attempts(id, execution_id→executions CASCADE, n, state, exit_code, started_at, finished_at)
workflow_runs(id, workflow_id→workflows, state, started_at, finished_at, context_json)
workflow_node_runs(id, run_id→workflow_runs CASCADE, node_id, state, execution_id NULL,
  output_json, started_at, finished_at)
events(id, ts, severity, type, project_id NULL, execution_id NULL, title, body, read INT, data_json)
notification_settings(project_id NULL, type, in_app INT, desktop INT, PRIMARY KEY(project_id,type))
metrics_samples(ts, cpu_pct, mem_pct, disk_pct, procs, ports)   -- ring theo retention
port_bindings(id, project_id, action_id NULL, port, label)       -- port gán cho project/service
file_backups(id, path, backup_path, created_at, reason)
```

## Chỉ mục quan trọng
`executions(project_id, started_at DESC)`, `executions(state)`, `events(ts DESC)`, `events(read, severity)`, `actions(project_id, sort_order)`, `metrics_samples(ts)`.

## Runtime (không vào SQLite)
- `runtime/processes.json`: registry `{pid, startTime, cmdHash, executionId, projectId}`.
- RAM: terminal sessions, ring buffer output, port snapshot, process metrics.
- `logs/exec/<id>.log`: output hợp nhất (prefix kênh `o|e` + timestamp) để replay/tải xuống; rotate + nén `.gz`; retention theo `settings.retention`.

## Toàn vẹn & bảo mật
- `env_vars.value` của secret mã hóa AES-256-GCM (khóa trong data dir, quyền 0600). `env_snapshot_json` không lưu giá trị secret.
- Xóa project CASCADE actions/modules/members; `executions.project_id` giữ lại (SET NULL) để bảo toàn lịch sử.
- Backup = `VACUUM INTO` + zip config; restore kiểm `schema_version`.

---
## Phụ lục — Điều chỉnh khi triển khai (migration `0001_init.sql`, nguồn sự thật là file SQL)
- `executions`: `project_id/action_id/workspace_id/workflow_run_id/parent_execution_id` đều FK **ON DELETE SET NULL** (xóa project vẫn giữ lịch sử chạy); CHECK `trigger`.
- `workflow_runs.workflow_id` nullable + SET NULL; `workflow_node_runs.execution_id`, `events.project_id/execution_id` SET NULL.
- `notification_settings`: bỏ PK, dùng UNIQUE INDEX `COALESCE(project_id,''), type` (NULL không chống trùng trong PK).
- `workspace_deps`: FK ghép tới `workspace_members` cho cả hai đầu, CHECK cấm tự phụ thuộc.
- `ui_profiles`: UNIQUE INDEX một phần — tối đa 1 profile `is_active=1`. `projects`: UNIQUE INDEX một phần trên `repo_path` (bỏ NULL), CHECK `default_port` 1..65535.
- FK bổ sung ON DELETE: `actions.module_id/env_profile_id`, `env_profiles.parent_id`, `workspaces.shared_env_profile_id`, `workspace_members.start_action_id`, `port_bindings.action_id` → SET NULL; `terminal_profiles.project_id`, `port_bindings.project_id` → CASCADE. `env_profile_history.profile_id` cố ý KHÔNG có FK (lịch sử sống sau khi xóa profile). `env_profiles.scope_id` không FK (đa hình), CHECK `scope='global' ⇔ scope_id IS NULL`.
- `settings` thêm `updated_at`; `metrics_samples.ts` là INTEGER PRIMARY KEY; CHECK 0/1 cho cờ boolean; `UNIQUE(execution_id,n)`, `UNIQUE(run_id,node_id)`.
- Chưa có CHECK cho cột enum (state, severity, kind, category, exec_mode, output_dest) — thêm bằng migration sau khi domain chốt; default `kind='custom'`, `exec_mode='oneshot'`, `output_dest='panel'` là tạm.
- `ExecutionState` dùng snake_case: `pending|queued|starting|running|succeeded|failed|cancelled|timed_out`.
