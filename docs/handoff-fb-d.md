# Bàn giao FB-D (Workspace DAG) — sau FB-D2

Nhánh `feat/portal-feedback-r3` (chưa push). Thiết kế: `docs/design/15-workspace-dag.md` (Phụ lục C = tiến độ). Hợp đồng API: `docs/17` mục "Workspace DAG". D3 (canvas Chạy/Xem) do agent khác làm trong `apps/web/src`.

## Đã xong (FB-D1)

- Contract: `packages/contracts/src/workspace-dag.ts` (+ `workspaces.ts`). Lõi: `packages/core/src/workspaces/dag.ts`, vector chung `packages/core/test/workspaces/graph-vectors.json` (bản web D3 phải đọc cùng file).
- Migration `0012-workspace-dag.sql` (chỉ cộng; mặc định = hành vi cũ) + `rollback/0012-down.sql` (chạy tay, test up→down→up). D2 dùng bảng `workspace_runs`, `workspace_run_nodes`, `workspace_run_attempts`; **không đổi schema**.
- Repository: điều kiện cạnh, trường node, `graph_revision`, `baseRevision` → `WorkspaceGraphStaleError`. Backup: cột mới import-optional có mặc định.
- Service: khóa đồ thị khi có run active (409 `WORKSPACE_BUSY`), `validateGraph`, `graph()` có `revision`/`criticalPath`.
- Server: `POST /graph/validate`, `PATCH /dependencies/:m/:d`, `PUT /graph` (settings, baseRevision), 409 `WORKSPACE_GRAPH_STALE`.

## Đã xong (FB-D2) — engine theo sự kiện

- **Core** `packages/core/src/workspaces/scheduling.ts`: hàm thuần `edgeVerdict` (satisfied/waiting/blocked/not_met theo điều kiện cạnh), `decideNode`, `shouldRetry`, `retryDelayMs` (`min(max, delay·factor^(n-2))·(1±jitter)`), `maxAttemptsOf`, `summarizeStates`, `isFinalNodeState`.
- **Scheduler** `packages/modules/src/workspaces/scheduler.ts` (`RunScheduler`, một cho mỗi run start). API: `begin`, `onExecution`, `cancel(stopStarted)`, `allowedActions`, `perform(memberId, action)`, `dispose`. Nội bộ: pha node `idle|startup|follow|frozen`; hàng đợi sẵn sàng theo (layer, thứ tự hiển thị); slot chỉ giữ ở pha khởi động; `queued` + `slot_wait` chỉ khi thật sự hết slot; một timer mỗi node (settle/deadline/retry) + một re-check chạy lùi ≤5 s (reset mỗi sự kiện). Mọi đường vào đi qua `run()` = lô `work()` → `pump()` (chỉ khi depth 1) → một `flush()`. **Không còn polling 20 ms.**
- **Timeout**: `timeoutMs` của node > `readyTimeoutMs` > 120 s. Chỉ hủy execution `queued/starting`; `running` giữ nguyên (không rollback) trừ khi còn lượt retry. Luôn đặt pha `frozen` TRƯỚC khi gọi hủy (hủy có thể phát sự kiện đồng bộ).
- **Retry**: lần thử bị hủy không retry; hết lượt → `retries_exhausted`; retry thủ công trên node `failed` cấp ngân sách mới. `failurePolicy` mặc định `continue`; `fail_fast` hai lượt (bỏ node chờ, rồi dừng node đang khởi động); lỗi `onError:'continue'` → `failed` + `tolerated`, không kích hoạt fail_fast và không tính vào `partial`.
- **Hành động node** (409 `WORKSPACE_NODE_ACTION_INVALID {state, allowed}` nếu sai): pending→skip; queued→skip/cancel; starting/running→cancel; retrying→retry_now/skip/cancel/mark_success; failed→retry/retry_now/skip/mark_success; blocked→skip. `skip`/`mark_success` ghi audit `events` (`workspace.node.skip|mark_success`, kèm reason). Run đã kết thúc được mở lại bởi hành động (trừ `cancelled`; nếu có run khác đang chạy → Busy).
- **Retry run** (`POST /runs/:id/retry`): `failed` (giữ node đã succeeded + service đang chạy), `branch` (node chọn + hậu duệ chưa succeeded), `all`; tạo run mới `resumeOf`. **Run theo phạm vi** (`scope`, `/members/:id/run`, `/stop {scope}`): view chỉ gồm member trong phạm vi; nguồn ngoài phạm vi xét một lần theo trạng thái sống.
- **Lưu DB** `packages/storage/src/repositories/workspace-runs.ts`: service giữ RAM làm nguồn sự thật, flush gộp 250 ms + khi kết thúc, dọn ≤100 run/workspace ≤90 ngày khi kết thúc. `recoverOnStartup()` (gọi sau `executions.recoverOnStartup()` trong `projects/service.ts`): run đang chạy → `failed`/`INTERRUPTED`; pending/queued/retrying → `skipped`, starting → `failed`, running giữ nguyên (reason `interrupted`). Thiếu repo `runs` → chế độ chỉ-RAM (dùng trong test cũ).
- **Realtime** (`apps/server/src/server.ts`): `workspace.run` gộp ≤4 Hz/workspace (đầu tiên, run mới, đổi status gửi ngay; còn lại trailing flush); delta `workspace.node.state`, `workspace.run.state`, `workspace.member.live` (gộp 100 ms, bỏ qua khi run đang giữ execution). `workspaces.changed` phát theo mỗi snapshot đã gửi. **Chưa** phát `revision` trong `change:'graph'` (D3/D4).
- **Server routes mới**: `POST /runs/:id/cancel|retry`, `GET /runs/:id/nodes/:memberId`, `POST /runs/:id/nodes/:memberId/actions`, `POST /members/:id/run|stop`; `GET /runs?status&limit&before`; `/start` không còn 422 cho `scope`/`maxConcurrency`/`failurePolicy`. DTO run/member có đủ trường D2 (bắt buộc). `DuplicateStartError` → 409 `ACTION_ALREADY_ACTIVE`.
- **Mock e2e** `apps/web/e2e/workspaces-workflows-support.ts` có trường D2 + trường D1 còn thiếu (member `label/timeoutMs/retry/onError/enabled/position`, dependency `condition`, workspace `maxConcurrency/failurePolicy/graphRevision`, graph `revision/criticalPath`); typecheck sạch. Mock **chưa** mô phỏng endpoint mới (cancel/retry/actions) — D3/D5 thêm khi cần.

## Test và cổng

- Mới: core scheduling 37; storage runs 6; modules scheduler 37 (fake timers: 200 node `maxConcurrency` 8, retry/backoff/timeout, điều kiện, fail_fast, cancel giữa chừng, hành động thủ công + audit, retry nhánh, scope, restart → interrupted); server routes +7; realtime cập nhật (lọc theo type, trường mới, delta).
- Test cũ đổi có chủ đích: realtime (lọc `workspace.run`, thêm trường), routes "sau restart" (run còn trong DB), routes "422 scope" → test chạy theo phạm vi; fixture web (`tasks-model.test.ts`, `workspace-model.test.ts`) thêm trường bắt buộc. `modules/test/workspaces/service.test.ts` (24) chạy **không sửa**.
- **Flaky theo tải**: `routes.test.ts` "stops members in reverse dependency order" (và đôi khi "blocks the dependents…") cần node khởi động < `settleMs` 400 ms; fail khi load > ~9 trên 4 core, cả trên HEAD cũ (đã kiểm bằng worktree sạch). Chạy lại khi máy rảnh.
- Lỗi ngoài phạm vi D2 đang có trong cây: `modules` `git/safety` + `performance/output` (timeout dưới tải), `web` `bottom-panel` + `workspace-fields` và 3 lỗi eslint trong `apps/web/.../graph` (việc của D3), prettier 2 file `apps/web/e2e/workspace-dag-*` (D3).

## Còn lại / lưu ý cho D3–D5

- D0: `@xyflow/react` đã cài + commit (97efb4a). Còn spike layout (tự viết vs dagre) và số đo `vite build` — ghi vào `docs/design/15` Phụ lục C và `tasks.md`.
- D3 dùng delta `workspace.node.state` để cập nhật từng node; `workspace.run` chỉ để đồng bộ lại (≤4 Hz). Sau `server.hello` bootId mới: refetch run đang xem (đã lưu DB).
- UI đề xuất `maxConcurrency` mặc định 4 (Q4); DB/contract mặc định `null`.
- D5 cần mock endpoint hành động node + xác nhận (Q7) và hiển thị `tolerated`/`overridden`.
