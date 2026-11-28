# STATUS — Developer Workspace Portal (tóm tắt cho phiên làm việc sau)

**Cập nhật:** 2026-11-26 · Ubuntu, Node.js `v22.22.1`, npm `9.2.0`. Checkout hiện tại bắt đầu từ tài liệu; source mới được triển khai theo kế hoạch Specify, không kế thừa sản phẩm Windows được mô tả trong các báo cáo cũ.

**Báo cáo lịch sử 2026-11-22:** Phase 0, UX-0, Phase 1 (Wave 1 + UX-1), Phase 2 backend, Phase 2 web (Wave 2b) và WP-F được ghi là hoàn tất; UX gate PASS có điều kiện. Phase 3 được ghi là bước kế tiếp.

## US7 — Giám sát, Files, Backup, Profiles (T058–T065) hoàn tất; UX gate PASS sau khi sửa B1/B2 (2026-11-28)
- **Monitoring/Notifications**: events/notifications (migration `0008`, không FK, dedupe theo execution/run, preference theo project), `MonitoringService` (dashboard, metrics `/proc`/`os`, retention; nguồn không đọc được → `unavailable`/`last-known`, không bịa số), `firstErrorLocation` (SC-004), giao trình duyệt opt-in trung thực (`denied` → chỉ in-app).
- **Files/Editor**: `FileSystemGuard` (allowed roots, realpath, chặn `..`/symlink thoát root/fifo, TOCTOU, ghi nguyên tử + etag, bản sao phục hồi), `.git` chỉ đọc, quyền mở file ngoài project MỘT LẦN (không `addRoot` vĩnh viễn — nợ cũ đã xử lý), `ExternalEditorLauncher` không shell, không thay editor âm thầm.
- **Backup/Profiles**: snapshot `dwp-config-snapshot` v1 (checksum; export mặc định KHÔNG secret, includeSecrets cần confirm + audit), restore bằng token xem trước một lần, thay thế trong một transaction + `pre-restore-*.json`, rollback hoàn toàn khi lỗi, chặn khi có execution đang chạy; migration `0009` (app_profiles một active, external_editors).
- **API/Web**: `docs/18-monitoring-files-backup-contract.md`; Dashboard `/`, chuông + `/notifications`, `/files`, `/settings/*`.
- Kiểm chứng: vitest; Playwright mocked 42 + server thật 12 (`monitoring-files-backup-real.spec.ts`). Báo cáo: `docs/ux-reviews/monitoring-files-backup.md`. Playwright config chuẩn đặt `workers: 1` vì các spec dùng chung một API/DB (spec restore thay cấu hình toàn cục).
- **Còn nợ:** backlog UX-7; export vẫn kèm giá trị env override không có cờ secret (UI cảnh báo); dashboard quét /proc mỗi lần gọi; bảng cấu hình mới phải thêm vào `BACKUP_TABLES`; chuỗi tiếng Anh từ server hiện nguyên văn ở vài chỗ.

## US6 — Workspaces & Workflows (T052–T057) hoàn tất; UX gate PASS có điều kiện đã đáp ứng (2026-11-28)
- **Core**: `workspaces/dependency-graph` (acyclic, lớp topo, start/stop order, `blockedBy`), `workflows/engine` thuần tất định (điều kiện success/failure/always/expression không eval, retry, timeout, hủy lan truyền, output passing `${nodes.<id>.output}` không qua shell, từ chối target từ xa).
- **Storage/modules**: migrations `0006-workspaces`, `0007-workflows` (run giữ lại khi xóa định nghĩa); `WorkspacesService` (start không block, dependency "sẵn sàng" khi `running` giữ ≥`settleMs` hoặc `succeeded` theo cấu hình member, partial failure → `blocked`, stop ngược, start lặp idempotent), `WorkflowsService` (node action qua `ExecutionService`, node script qua runner riêng không shell, cwd trong project). `ExecutionService.startAction` nhận `workspaceId` cho env layer workspace.
- **API/Web**: `docs/17-workspaces-workflows-contract.md`; `/workspaces(/:id)`, `/workflows`, `/workflow-runs/:id`; realtime `workspace:<id>`/`workflow-run:<id>` + polling dự phòng. Giới hạn đồng thời mặc định server nâng lên **16** (`DWP_MAX_CONCURRENT_EXECUTIONS`) để workspace 5 service không tự xếp hàng (SC-003).
- Kiểm chứng: vitest; Playwright mocked 29 + server thật 9. Báo cáo: `docs/ux-reviews/workspaces-workflows.md`.
- **Còn nợ:** SC-003 đo 877–918 ms trên máy tải (sát ngưỡng 1000 ms); run workspace chỉ trong bộ nhớ (50 gần nhất; `/status` suy ra từ execution nên vẫn đúng sau restart); thời gian "sẵn sàng" chỉ theo trạng thái execution (chưa health/port check); backlog UX-7.

## US4 — Processes & Ports (T038–T044) hoàn tất; UX gate PASS (2026-11-28)
- **Host** (Linux, đọc `/proc`): `LinuxProcessInspector` (identity pid/ppid/startTicks, cây, chống pid reuse), `ProcessTerminator` (kiểm lại identity trước từng tín hiệu; không bao giờ kill pid ≤2, backend, hay tổ tiên của backend), `LinuxPortInspector` (LISTEN từ `/proc/net/tcp{,6}` + map inode→pid, `isAvailable` bằng bind thử). Windows: `UnsupportedPlatformError` (route trả 501).
- **Modules/storage**: `ProcessesService` (managed/orphan/lost/unmanaged; dừng unmanaged chỉ khi `acknowledged:true`; không tự kill orphan), `PortsService` (check, suggest ≤3 cổng, preflight không dừng chủ cổng, binding), migration `0004` (`port_bindings`, `managed_processes`), `actions.port` được expose.
- **API/Web**: `docs/15-processes-ports-contract.md`; `/processes`, `/ports`, hộp thoại preflight (SC-005: ≤2 thao tác). Dừng unmanaged cần checkbox xác nhận hậu quả + `expectedStartTicks`.
- Kiểm chứng: vitest host/modules/server; Playwright mocked 31 test + server thật 4 test (`processes-ports-real.spec.ts`: managed listener, preflight cổng bị chiếm + đổi cổng, dừng unmanaged thật, protected không có nút dừng). Báo cáo: `docs/ux-reviews/processes-ports.md`.
- **Còn nợ:** backlog UX-7 (processes-ports.md); `startTicks` null mất lớp chống pid reuse (backend nên từ chối); quét /proc dùng IO đồng bộ (~50–200 ms); chỉ Linux.

## US5 — Environments & Git (T045–T051) hoàn tất; UX gate PASS sau khi sửa B1 (2026-11-28)
- **Environments**: resolver lõi theo precedence `host < project < profile (cha→con) < workspace < env file < action < override khi chạy` (docs/01 mục 4), chặn chu trình/khóa trùng/biến required thiếu (không in giá trị); secret mã hóa AES-256-GCM (`<dataDir>/secret.key` 0600, AAD = `profileId:key`), đọc mặc định masked, `revealSecret` ghi audit (không lưu giá trị); export mặc định không secret; snapshot env của execution tạo lúc xếp hàng và bất biến; migration `0005`.
- **Git** (CLI, không shell, env sạch, che credential trong URL): đọc status/log/diff/branches/remotes; thao tác ghi an toàn vs hủy diệt (discard, reset --hard, clean, force push, delete branch --force, amend, rebase, checkout force) — hủy diệt bắt buộc describe → token một lần gắn fingerprint repo (stale/expired/used → 412 kèm mô tả mới); path không thoát repo; project phải là root repo.
- **API/Web**: `docs/16-environments-git-contract.md`; `/environments`, `/repositories` (SC-006: stage→commit 4 thao tác); chọn env profile trong form action.
- **Sửa trong gate:** B1 rò secret (tắt cờ Secret làm lưu plaintext) — chặn ở server + UI. Báo cáo: `docs/ux-reviews/environments-git.md`.
- Kiểm chứng: vitest; Playwright mocked 27 + server thật 5 (`environments-git-real.spec.ts`: layering, secret không rò, required thiếu, git commit SC-006, discard với token stale).
- **Còn nợ:** backlog UX-7; hậu quả Git do server trả tiếng Anh; banner commit tiếng Anh; mọi biến phạm vi project/action chưa có UI sửa; workspace layer env chưa có luồng gọi UI.

## US2 — Executions (T023–T031) hoàn tất; UX gate PASS (2026-11-28)
- **Core** (`packages/core/src/executions`): state machine 8 trạng thái, command builder (executable+args, shell chỉ khi tường minh, che secret trong snapshot), scheduler (giới hạn đồng thời, tuần tự theo group, chặn start trùng, retry giữ lịch sử attempt, planRerun). **Host/modules**: `NodeProcessDriver` tách stdout/stderr, `ExecutionRunner` (timeout → `timed_out`, hủy cả cây tiến trình, batch output), `LogStore` (JSONL xoay vòng tối đa 5×1 MiB/execution, đọc `afterSeq`), `ExecutionService` (tích hợp scheduler+runner+log+lịch sử, retry, rerun, recover khi restart: execution dở dang → `failed`/`INTERRUPTED`).
- **Storage**: migration `0003-executions.sql` (lịch sử bền, không FK tới project/action nên giữ khi xóa), `ExecutionsRepository`; action có `timeoutMs`, `maxAttempts` (lưu `retry_json`).
- **API/realtime**: `docs/14-executions-contract.md` (CRUD action, run/list/queue/detail/output/log/cancel/rerun; WS `execution:<id>`, `executions`). **Web**: `/executions`, `/executions/:id`, cấu hình Actions trong project detail, `OutputViewer` (kênh có nhãn chữ, giới hạn 2000 dòng, bù `afterSeq`), client WebSocket có resume.
- Kiểm chứng: vitest 217+ pass; Playwright (Chrome Ubuntu) mocked + server thật (hai kênh output, đồng thời, tuần tự, hủy, rerun). Báo cáo: `docs/ux-reviews/executions.md`.
- **Còn nợ:** backlog UX-7 (executions.md); chưa có test live-output qua WS thật (e2e mocked chạy đường polling); log tải về trộn stdout/stderr; Windows chưa kiểm; test runner nhạy tải máy cao (đã nới timeout).

## Foundation — T001–T013 hoàn tất; UX gate PASS
- Workspace npm/TypeScript, contracts, SQLite migration runner, host boundaries, Fastify localhost security/session, realtime hub và React/Ant Design 6 shell đã được tạo.
- `npm test`: 3 file / 9 test pass. `npm run typecheck`, `npm run lint`, `npm run build`: pass. Build cảnh báo initial JS chunk `822.77 kB` minified (`262.09 kB` gzip); gallery lazy chunk `30.11 kB` (`10.46 kB` gzip).
- `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`: 6/6 pass trên production preview Ubuntu/Chrome với `VITE_DS=1`. Dark/light × 1280/1024/768/390 không tràn ngang; axe WCAG 2.0 A/AA, 2.1 A/AA, 2.2 AA: **0 violations** cho 8 trạng thái shell, gallery và confirmation dialog. Cold-load FCP trung vị 564 ms (5 context mới).
- 6 ảnh shell và 1 ảnh gallery được lưu tại `docs/ux-reviews/assets/t013/`; review/evidence và rubric score nằm trong `docs/ux-reviews/t013-foundation.md`. `ui-ux-owner` re-review: **PASS**, cả 8 tiêu chí ≥4/5; T013 đã được đánh dấu hoàn tất. Bundle ban đầu vẫn là debt cần theo dõi.
- `node:sqlite` hiện phát `ExperimentalWarning` trên Node `22.22.1`; đây là trạng thái runtime đã biết.

## US1 — Projects (T014–T022) hoàn tất; UX gate PASS (2026-11-27)
- Backend T014–T018 (detect/import/CRUD/modules/actions/run/stop, execution trong bộ nhớ) + web T019–T021: màn `/projects` (bảng ≥769px, thẻ ≤768px; tìm/lọc/sắp xếp/nhóm client-side tối đa 200 project; yêu thích/ghim/lưu trữ; Build/Run/Stop một chạm), `/projects/import` (phát hiện chỉ đọc, không tick sẵn, duplicate/conflict/unknown có lối đi, tạo thủ công không action), `/projects/:id` (modules, actions, output, Stop, xóa record có xác nhận và bị chặn khi đang chạy).
- `GET /projects` trả thêm `actions:[{id,category,name}]`. API client tự `POST /session` đúng một lần khi gặp 401 rồi thử lại một lần.
- Kiểm chứng: typecheck/eslint/prettier sạch; vitest 47/47; Playwright (Chrome Ubuntu) 26 test gồm hành trình thật SC-001 (5 thao tác) và ma trận axe/overflow. Chi tiết: `docs/ux-reviews/projects.md`.
- **Playwright config** giờ chạy API+Vite cô lập (cổng 7806/5186, data dir tạm `DWP_E2E_DATA_DIR`); dùng `DWP_PORT`/`DWP_WEB_PORT` để đổi. Chrome ghi 1 dòng console cho 401 bootstrap — test lọc dòng này.
- **Còn nợ:** backlog UX-7 trong `projects.md`; polling execution tải cả output mỗi giây (xử lý ở US2); execution mất khi backend restart; chưa kiểm Windows; initial bundle vẫn lớn (màn Projects đã lazy).

## Cách chạy trên Ubuntu
- `npm install` — cài workspaces; yêu cầu Node.js `>=22`.
- `npm run dev` — khởi động API tại `127.0.0.1:7800` và Vite tại `127.0.0.1:5180`. Mở `http://127.0.0.1:5180/`; gallery `/_ds` chỉ có trong dev hoặc khi `VITE_DS=1`.
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- E2E trên Ubuntu có Chrome hệ thống: `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`. Nếu không có Chrome, cài browser Playwright bằng `npx playwright install chromium` và chạy `npm run test:e2e`.

## Được ghi nhận trong báo cáo lịch sử (không xác minh được trong workspace hiện tại)
| Vùng | Nội dung | Test |
|---|---|---|
| `packages/contracts` | errors, ws, system, projects, events, env-profiles, actions, detect, fs, terminal/ui-profiles, external-editors, execution, host | — |
| `packages/core` | env resolver (8 tầng), command builder, execution FSM + scheduler, dep graph, port, workflow engine, detect | 263 |
| `packages/storage` | node:sqlite, migration 0001 (toàn schema), settings/projects/modules/actions/events/env/terminal/ui/editors repo, mã hóa secret AES-GCM | ~150 |
| `packages/host` | runner (tee/adopt), terminator (kill cả cây), inspector, ports, PTY, shells, FileSystemGuard, launcher; win32 + linux (chưa chạy thật) | 92 |
| `apps/server` | Fastify, auth token/cookie, Host/Origin, WS hub (seq/resume), health/settings, projects/actions/detect/import/fs-browse, env-profiles, terminal-profiles, ui-profiles, external-editors | ~400 |
| `apps/web` | design system antd 6 (theme, StatusTag, SecretField, ConfirmDialog, CommandPalette, ProjectCard, TerminalPane…), shell, `/_ds`, prototype Overview/Projects/Terminals (MOCK), api client (REST/WS/reconnect/resume), Playwright 93 + axe 0 vi phạm | 232 + 93 e2e |

Docs: `docs/01…10`, `docs/design/*`, `docs/ux-reviews/uxl-prototypes.md` (UX gate prototype: PASS có điều kiện), `docs/09-wave1-brief.md`, `docs/10-phase2-brief.md` (quy tắc & hợp đồng cho agent).

## WP-F + UX gate Wave 2b (ui-ux-owner) — gate **PASS có điều kiện**, chi tiết `docs/ux-reviews/wave2b-gate.md`
- **DS/shell đã sửa:** Tooltip đủ contrast (cặp màu `palette.tooltip*`, `--dwp-tooltip-*`) · breadcrumb **chỉ ở header** (`shell/breadcrumbs.ts` `useBreadcrumb`, tên project/action thật; `PageHeader` bỏ prop `breadcrumb`) · `AppearanceSyncProvider` ở `App.tsx` (theme/density đồng bộ UI profile toàn app) · ConfirmDialog gắn `aria-describedby` thủ công (rc-dialog bỏ aria-* của Modal) · **`GuardedButton`** (khóa nhưng focus được, lý do ở tooltip + `aria-describedby`) cho Build/Run/Stop · ProjectCard: Ghim/Lưu trữ trong menu, `BranchChip dirty=undefined`, ≤768px gom nút split · palette `#project` + Overview dùng `useProjectList` (xóa `_mock/projects.ts`, `useProjectActions.ts`; phần còn lại MOCK có nhãn) · cheat sheet có nhóm Project Detail/Action Config/Environments · toast xuống góc dưới phải, toast kết quả “thụ động” (`pointer-events:none`) · `SecretField.defaultRevealed` (đã bỏ hack ở `SecretVarCell`) · `keyChord.ts` (chuỗi `g`+chữ không còn kích hoạt phím `f/p/a/e` của card).
- **Cách chạy e2e thật (không đụng agent khác):** server `DWP_PORT=7806 DWP_DATA_DIR=<tmp> DWP_DEV_UI_PORTS=5186 npx tsx apps/server/src/main.ts`; web `DWP_API_PORT=7806 DWP_WEB_PORT=5186 npx vite --port 5186 --strictPort` (cwd `apps/web`); `DWP_WEB_PORT=5186 npx playwright test -c apps/web/playwright.config.ts --workers=1`. Mỗi test cần `?token=dev-token` (`fixtures.open` đã thêm). Spec dùng chung DB: dọn project cũ trước khi chạy `settings`/`projects` (script mẫu: xóa mọi project qua `DELETE /projects/:id?confirm=true`).
- **Test mới:** `apps/web/e2e/shell-debt.spec.ts` (WP-F, 20 luồng + ma trận ảnh/axe 3 viewport × 2 theme), `test/{overview,breadcrumbs,appearance-provider,toast}.test.*`; `fixtures.ts` có `seedProjects/removeProjects`, `prepare({uiProfile:'real'})`.
- **Còn nợ (không chặn):** Env bỏ `KeyHint Ctrl+N` (Chrome giữ) · tab Actions: bỏ qua phím `e/Del` khi `isChordPending()` + dùng `GuardedButton` · breadcrumb Env hiện “Chi tiết” (cần tên profile) · `test/settings/fake-server.tsx` hết đúng kiểu sau khi contracts `AppSettings` thêm `alerts/metrics*` · header workspace/chuông/status bar vẫn MOCK (đã gắn nhãn) · palette `#` tối đa 100 project · chưa thử screen reader thật.

## Quyết định then chốt
Node/TS modular monolith · Fastify+ws · node:sqlite · @lydell/node-pty · React+Vite+Ant Design 6 · npm workspaces · Git qua CLI · log ra file · process sống sau backend restart (re-adopt). Agent `ui-ux-owner` (`.claude/agents/`) sở hữu design system + UX gate (rubric `docs/08`).

## Việc tiếp theo
0. **US2 (T023+):** engine thực thi, lịch sử, output realtime.
1. **Wave 2b (web Phase 2):** Project Explorer/Detail, Action Config, Environment Manager, Settings (terminal/UI profile, editors) nối API thật; `ui-ux-owner` làm blueprint + gate.
2. **Phase 3:** engine thực thi + terminal thật (ProcessRunner → FSM → scheduler → WS output; PTY session).
3. Đồng bộ theme/density với server (`AppSettings`); thêm mã `FORBIDDEN_ORIGIN`; hub cần "retire topic".

## Việc phải xử lý trước/trong Phase 3 (nợ kỹ thuật & rủi ro)
- **Windows + cmd:** process qua `.cmd`/`useShell` buộc không detached (mất output nếu detached) → chết theo backend; `.exe` trực tiếp detached sống sót. Cần quyết định per-action (mặc định không detached, bật khi cần sống sau restart).
- `taskkill /T` không `/F` bị từ chối với process console → "graceful" chỉ thật trên Linux. PowerShell khởi động chậm (3–15s) → gọi `inspector.warmUp()` lúc khởi động.
- Lưu `ProcessIdentity` (startTime+cmdHash) + offset log vào `runtime/processes.json` để `adopt()` sau restart.
- **ReDoS** chưa chặn cho regex điều kiện (core). Quote cmd `%VAR%` vẫn bị mở rộng.
- **Allowlist FileSystemGuard:** mở editor ngoài project với `confirm` gọi `host.files.addRoot` vĩnh viễn → thêm cơ chế "cho phép một lần" trước khi làm API `/files/*` (Phase 6).
- Env của terminal profile và `envOverrides` của action lưu plaintext → secret phải để trong env profile.
- Tiếng Việt từ lệnh nội bộ cmd thành `?` (ANSI code page); child UTF-8 thì đúng.
- **Chưa kiểm chứng:** nhánh Linux/darwin (host, storage 0600, server shutdown) — cần CI ubuntu + WSL có Node; WebGL xterm, IME/paste lớn, screen reader thật.
- Dọn tay: 2 thư mục tạm `%TEMP%\dwp-storage-QrFdlO`, `%TEMP%\dwp-storage-s6o3QA` (chứa secret.key test).
- UX-7: bộ phím terminal, tablist có ✕, bảng giá trị ẩn cho Sparkline, virtualize list view, chunk design-system ~550KB.

## Lưu ý
- 7 skill ở `~/.agents/skills` chưa link vào `~/.claude/skills` (archify, investigate-first, lean-build, migration, safe-refactor, surgical-patch, verify-and-stop) → đọc trực tiếp SKILL.md khi cần.
- `.specify/`, `.claude/skills/speckit-*` do `specify init` sinh; `.claude/agents/ui-ux-owner.md` do tôi tạo.
