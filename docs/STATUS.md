# STATUS — Developer Workspace Portal (tóm tắt cho phiên làm việc sau)

**Cập nhật:** 2026-11-26 · Ubuntu, Node.js `v22.22.1`, npm `9.2.0`. Checkout hiện tại bắt đầu từ tài liệu; source mới được triển khai theo kế hoạch Specify, không kế thừa sản phẩm Windows được mô tả trong các báo cáo cũ.

**Báo cáo lịch sử 2026-11-22:** Phase 0, UX-0, Phase 1 (Wave 1 + UX-1), Phase 2 backend, Phase 2 web (Wave 2b) và WP-F được ghi là hoàn tất; UX gate PASS có điều kiện. Phase 3 được ghi là bước kế tiếp.

## Foundation — T001–T012 hoàn tất; T013 chờ UX-owner gate
- Workspace npm/TypeScript, contracts, SQLite migration runner, host boundaries, Fastify localhost security/session, realtime hub và React/Ant Design 6 shell đã được tạo.
- `npm test`: 3 file / 9 test pass. `npm run typecheck`, `npm run lint`, `npm run build`: pass. Build cảnh báo chunk JS `849.92 kB` minified (`269.87 kB` gzip).
- `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`: 5/5 pass. Dark/light × 1280/1024/768/390 không tràn ngang; axe WCAG 2.0 A/AA, 2.1 A/AA, 2.2 AA: **0 violations ở mọi mức** cho 8 tổ hợp và gallery. Kiểm tra palette, `g p`, bottom panel, đổi theme, mobile navigation; không có console error.
- Sáu ảnh shell bắt buộc lưu tại `docs/ux-reviews/assets/t013/`; báo cáo và điểm rubric sẽ được ghi tại `docs/ux-reviews/t013-foundation.md`. **Chưa đánh dấu T013 done cho tới khi ui-ux-owner kết luận.**
- `node:sqlite` hiện phát `ExperimentalWarning` trên Node `22.22.1`; đây là trạng thái runtime đã biết.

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
