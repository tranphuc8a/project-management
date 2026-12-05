# Bàn giao FB-D (Workspace DAG) — sau FB-D1

Nhánh `feat/portal-feedback-r3`, commit `3decb89` (chưa push). Thiết kế: `docs/design/15-workspace-dag.md` (Phụ lục C = tiến độ). Hợp đồng API: `docs/17` mục "Workspace DAG".

## Đã xong (FB-D1)

- Contract: `packages/contracts/src/workspace-dag.ts` (+ `workspaces.ts`). Lõi: `packages/core/src/workspaces/dag.ts`, vector chung `packages/core/test/workspaces/graph-vectors.json` (bản web D3 phải đọc cùng file).
- Migration `0012-workspace-dag.sql` (chỉ cộng; mặc định = hành vi cũ) + `rollback/0012-down.sql` (chạy tay, test up→down→up). Bảng `workspace_runs`, `workspace_run_nodes`, `workspace_run_attempts` đã tạo nhưng **chưa dùng** (D2).
- Repository: điều kiện cạnh, trường node, `graph_revision`, `baseRevision` → `WorkspaceGraphStaleError`. Backup: cột mới import-optional có mặc định (`BackupColumnSpec.optional/defaultValue`, kiểu `real`).
- Service: khóa đồ thị khi có run active (`WorkspaceBusyError`, 409), `validateGraph`, `graph()` có `revision`/`criticalPath`, stop theo cạnh mạnh.
- Server: `POST /graph/validate`, `PATCH /dependencies/:m/:d`, `PUT /graph` (settings, baseRevision), 409 `WORKSPACE_GRAPH_STALE`.

## Cố ý chưa làm / lưu ý cho D2–D3

- Engine vẫn coi mọi cạnh là `on_ready`; điều kiện, retry, timeout, `maxConcurrency`, `failurePolicy`, `enabled` được lưu nhưng **chưa có tác dụng** lúc chạy (D2). `POST /start` có `scope`/`maxConcurrency`/`failurePolicy` trả 422 đến khi D2 xong (xóa guard trong `routes/workspaces.ts`).
- Trường run từ engine (`attempt`, `summary`, `scope`, ...) đang **optional** để test realtime cũ chạy không sửa; D2 phát ra thì chuyển thành bắt buộc và cập nhật `apps/server/test/realtime/workspaces.test.ts`. `workspaces.changed.revision` chưa phát (D3).
- Mock e2e (`apps/web/e2e/workspaces-workflows-support.ts`) chưa có các trường mới.
- Test cũ chỉ đổi: danh sách migration, `toEqual` có thêm `condition`, fixture web có thêm trường bắt buộc.

## FB-D0 bị chặn

Tải tarball npm treo trong sandbox (metadata thì được) → chưa cài `@xyflow/react` (MIT, 13.0.3), chưa có lockfile/số đo `vite build`, chưa có commit `chore(web): add @xyflow/react`. Cần chạy ngoài sandbox: `npm install -w @dwp/web @xyflow/react`, rồi spike (layout tự viết vs dagre, gzip chunk, fps) và ghi số vào doc 15.
