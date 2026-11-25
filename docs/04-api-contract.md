# 04 — API Contract (v1)

Base: `http://127.0.0.1:<port>/api/v1`. Auth: cookie phiên (HttpOnly, SameSite=Strict) hoặc header `X-DWP-Token`. JSON, schema Zod ở `packages/contracts`. Danh sách phân trang: `?limit&cursor&q&sort`.

## Error model
```json
{ "error": { "code": "PORT_CONFLICT", "message": "...", "details": {}, "requestId": "..." } }
```
Mã chính: `VALIDATION_FAILED`(400) `UNAUTHORIZED`(401) `FORBIDDEN_PATH`(403) `NOT_FOUND`(404) `CONFLICT`/`DUPLICATE_EXECUTION`/`PORT_CONFLICT`(409) `CONFIRMATION_REQUIRED`(412) `INTERNAL`(500). Thao tác phá hủy trả `CONFIRMATION_REQUIRED` trừ khi body có `confirm:true`.

## REST endpoints

| Nhóm | Endpoint |
|---|---|
| System | `GET /system/health` · `GET /system/info` (OS, shells, tools) · `GET /system/metrics` · `GET/PUT /settings` |
| Projects | `GET/POST /projects` · `GET/PATCH/DELETE /projects/:id` · `POST /projects/detect {path}` (gợi ý) · `POST /projects/import {path, accept[]}` · `POST /projects/:id/favorite` · `GET/POST /projects/:id/modules` |
| Actions | `GET/POST /projects/:id/actions` · `PATCH/DELETE /actions/:id` · `POST /actions/:id/run {envOverrides?, profileId?}` · `POST /actions/:id/duplicate` |
| Executions | `GET /executions?project&state&from&to` · `GET /executions/:id` · `POST /executions/:id/cancel` · `POST /executions/:id/rerun` · `GET /executions/:id/output?stream&afterSeq` · `GET /executions/:id/log` (download) · `POST /executions` (ad-hoc) · `GET /executions/queue` |
| Terminals | `GET/POST /terminals` (profileId, cwd, cols, rows) · `PATCH /terminals/:id` (rename) · `DELETE /terminals/:id` · `POST /terminals/:id/resize` · `GET/POST/PATCH/DELETE /terminal-profiles` · `GET /terminal-profiles/detect` |
| Processes | `GET /processes` · `GET /processes/:pid/tree` · `POST /processes/:pid/stop|kill|restart` (`acknowledgeUnmanaged`) · `GET /processes/orphans` |
| Ports | `GET /ports` · `GET /ports/check?port=` · `GET /ports/suggest?from=` · `POST /ports/:port/release` (managed only) · `GET/POST/DELETE /port-bindings` |
| Git | `GET /git/:projectId/status|log|branches|remotes|stash|diff?path&staged|commit/:sha|graph` · `POST /git/:projectId/fetch|pull|push|checkout|branch|merge|rebase|stash|commit|reset|revert|cherry-pick` · `POST /git/clone` |
| Environments | `GET/POST /env-profiles` · `GET/PATCH/DELETE /env-profiles/:id` · `GET /env-profiles/:id/resolved?project&action` · `GET /env-profiles/:a/diff/:b` · `POST /env-profiles/import` · `GET /env-profiles/:id/export?format=env|json|yaml|properties&includeSecrets=` · `GET /env-profiles/:id/history` |
| Workspaces | CRUD `/workspaces` · `PUT /workspaces/:id/members` · `GET /workspaces/:id/graph` (topo order) · `POST /workspaces/:id/start-all|stop-all|restart-all|build-all|test-all` |
| Workflows | CRUD `/workflows` · `GET /workflow-templates` · `POST /workflows/:id/run` · `GET /workflow-runs/:id` · `POST /workflow-runs/:id/cancel` · `GET /workflows/:id/runs` |
| Files | `GET /files/tree?root&path` · `GET /files/content?path` · `PUT /files/content` (tạo backup) · `GET /files/search?q` · `GET /files/backups` · `POST /files/open-external {path, editorId}` |
| Notifications | `GET /events` · `POST /events/:id/read` · `GET/PUT /notification-settings` |
| Profiles (UI) | CRUD `/ui-profiles` · `POST /ui-profiles/:id/activate` · import/export |
| Backup | `POST /backup` · `GET /backup` · `POST /backup/restore` · `POST /export {kinds[], includeSecrets}` · `POST /import` |
| Analytics | `GET /analytics/builds|success-rate|failures|activity?range` |

## WebSocket `/ws`
Envelope: `{ "v":1, "seq":123, "ts":1732..., "topic":"execution:01H..", "type":"output|state|...", "data":{} }`

Client → server: `subscribe {topics[]}` · `unsubscribe` · `resume {topic, afterSeq}` · `terminal.input {id, data}` · `terminal.resize {id, cols, rows}` · `ping`.

Server → client events:
- `execution.state {id, state, exitCode?, attempt}` · `execution.output {id, stream:'stdout'|'stderr', chunk(base64|utf8), seq}` (batch ≤50ms)
- `terminal.output {id, data}` · `terminal.exit {id, code}` · `terminal.snapshot {id, scrollback}`
- `process.update {pid,...}` · `port.update {...}` · `metrics {cpu,mem,disk,procs,ports}`
- `workflow.node {runId, nodeId, state}` · `workflow.run {runId, state}`
- `notification {event}` · `resume.snapshot {topic, reason:'gap'}` · `server.hello {serverId, bootId}` (đổi `bootId` ⇒ backend restart ⇒ client refetch)

Khôi phục: mỗi topic có `seq` riêng; server giữ ring buffer; `resume` quá xa → `resume.snapshot` + client gọi `GET /executions/:id/output?afterSeq`.
