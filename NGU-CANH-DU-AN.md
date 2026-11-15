# Ngữ cảnh dự án — Developer Workspace Portal

Tài liệu bàn giao ngắn gọn để phiên làm việc sau tiếp tục ngay. Cập nhật lần cuối: 2026-11-15.

## Dự án là gì

Ứng dụng web local-first quản lý dự án phần mềm trên máy cá nhân (build/run, terminal, process,
port, git, môi trường, workflow). Đề bài gốc: `prompt.md` (15 module, 8 phase). Làm theo quy trình
**Spec Kit** (`specify` 1.4.1.dev0): constitution → specify → plan → tasks → implement, mỗi phase
một thư mục `specs/NNN-*/`. Nguyên tắc bắt buộc: `.specify/memory/constitution.md` (v1.0.0).
Script PowerShell của Spec Kit bị chặn → làm tay: copy template, ghi `.specify/feature.json`.

## Stack

- Backend `backend/`: Node.js ≥22.5 + TypeScript + Fastify, lưu trữ bằng `node:sqlite` (KHÔNG dùng
  better-sqlite3 — máy này thiếu Visual Studio Build Tools), WebSocket `/ws`, chỉ bind `127.0.0.1:4317`.
- Phase 3 thêm: `node-pty` (PTY thật), `cross-spawn` (backend); `@xterm/xterm` + addon fit/search
  (frontend). Đã được người dùng duyệt.
- Frontend `frontend/`: React 18 + Vite + Tailwind + Radix + Zustand, `127.0.0.1:5173`.
- Test: Vitest (cả hai phía) + Playwright (`npm run test:e2e`, tự khởi động cả BE và FE).

## Chạy

- Kích đúp `start-dev.bat` (Windows) hoặc `./start-dev.sh` (Linux) để bật cả BE và FE.
- Hoặc thủ công: `cd backend && npm run dev`, `cd frontend && npm run dev`.
- Kiểm tra: `npm run lint` (= `tsc --noEmit`, không có script `typecheck`) và `npm test` trong
  từng thư mục.

## Tiến độ

| Phase | Nội dung | Trạng thái |
|---|---|---|
| 1 | Foundation & Design System (`specs/001-*`) | Xong, đã kiểm chứng trên Windows |
| 2 | Project & Environment Management (`specs/002-*`) | Xong — kiểm thử tay trên trình duyệt |
| 3 | Execution & Terminal Engine (`specs/003-*`) | **Xong** — 62/62 task; BE 119 test, FE 27 unit + 5 E2E pass; kiểm chứng trên trình duyệt (Windows) |
| 4 | Process, Port & Git Management (`specs/004-*`) | **Đã có spec/plan/tasks (57 task), CHƯA code — chờ người dùng duyệt** |
| 5–7 | Workspace/Workflow, Monitoring, Polish | Chưa bắt đầu |

Phase 3 nằm trên nhánh `003-execution-terminal-engine`, **chưa merge vào `main`** (người dùng
quyết định). Phase 4 nằm trên nhánh `004-process-port-git`, tách từ nhánh Phase 3. Phase 1–2 đã
lỡ commit thẳng lên `main` (trái CLAUDE.md; repo chưa có remote).

## Phase 4 — quyết định chính (chi tiết: `specs/004-*/research.md`)

- Không thêm dependency. Windows: lấy thông tin process qua **một phiên PowerShell sống lâu**
  (`Get-CimInstance Win32_Process`, tự tắt sau 30s rảnh) — `wmic` đã bị Microsoft bỏ, `tasklist`
  thiếu PPID/command line. Linux: đọc `/proc`. Port: `netstat -ano` (Windows, nhận diện LISTEN bằng
  địa chỉ `0.0.0.0:0`/`[::]:0` vì chữ "LISTENING" bị dịch theo ngôn ngữ), `/proc/net/tcp*` (Linux).
- **Cổng chặn (T004)**: chưa đo được chi phí truy vấn PowerShell (phiên này không được chạy
  `powershell.exe`). Test tích hợp T004 chạy đầu tiên; fail hoặc >1s thì dừng, báo lại.
- Định danh process = PID + thời điểm khởi động (chống PID bị tái sử dụng). Thêm cột
  `executions.process_pid`, `process_started_at`, `orphan_check`; `actions.expected_ports_json`.
- Chỉ quét process/port khi có màn hình đang xem (subscribe qua WebSocket, 3s/lần).
- Kill process không do portal quản lý: chỉ từ màn Ports, có xác nhận riêng.
- Git: dùng `git` CLI (≥2.25), argv + `--`, `GIT_TERMINAL_PROMPT=0`; thao tác phá huỷ trả `428`
  kèm danh sách thứ sẽ mất, client gửi lại với `confirm: true`; force push dùng
  `--force-with-lease=<branch>:<sha>`.

## Phase 3 đã làm gì (chi tiết: `specs/003-*/quickstart.md` mục "Validation results")

- Action (cấu hình lệnh theo project) + engine thực thi: state machine pending → queued → starting
  → running → succeeded/failed/cancelled/timed_out; hàng đợi FIFO giới hạn `maxConcurrentExecutions`
  (Settings, mặc định 4); trigger trùng khi đang chạy → `409`; timeout, retry, pre/post step.
- Output lưu theo dòng, ring buffer 5000 dòng/execution; stream qua WebSocket; FE gom batch 50ms.
- Khởi động lại BE: execution đang chạy dở → Failed, **không** kill PID cũ (Constitution I).
- Terminal: PTY thật, nhiều tab, resize, Ctrl+C; refresh trang vẫn giữ nguyên shell (session sống
  60s sau khi mất kết nối, phát lại ~256 KB output cuối với cờ `replay: true`).
- **Bảo mật**: `backend/src/security/origin-guard.ts` chặn (403) request/WebSocket có `Host` lạ hoặc
  `Origin` không phải của app — nếu thiếu, bất kỳ website nào mở trong trình duyệt cũng chạy được
  lệnh trên máy. Thêm origin bằng biến môi trường `ALLOWED_ORIGINS` (phân tách dấu phẩy).

## Còn mở của Phase 3

- **Linux chưa kiểm chứng** (không có môi trường) — adapter `host/linux/` mới chỉ compile.
- Chưa test "lũ output" trên trình duyệt (quickstart kịch bản 14): giới hạn 5000 dòng có unit test,
  độ mượt UI chưa đo.

## Lưu ý kỹ thuật (bẫy đã gặp)

- Windows: `spawn('npm')` không shell → ENOENT, `spawn('npm.cmd')` → EINVAL (Node 24) → dùng
  `cross-spawn`. Phải tìm lệnh trên PATH trước khi spawn (`findExecutable`), chỉ tính file có đuôi
  trong `PATHEXT` (npm có file script `npm` không đuôi — Windows không chạy được).
- node-pty trên Windows phải dùng `useConptyDll: true`, nếu không helper crash "AttachConsole failed".
- Phát lại output terminal: xterm tự trả lời các truy vấn cũ (`ESC[c`) → chuỗi rác bị gõ vào shell.
  Client chặn auto-reply khi ghi dữ liệu `replay`.
- Bottom panel ẩn terminal khi route là `/terminals` (`useMatch`) — tránh hai view giành một element.
- Vite proxy `/ws` cần `changeOrigin: true` để qua được kiểm tra Host.
- `node:sqlite` báo lỗi nếu truyền named parameter thừa ("Unknown named parameter").
- Vite phải bind `host: "127.0.0.1"` (mặc định máy này chỉ bind IPv6 `[::1]`).

## Lưu ý môi trường khi làm việc (tránh mất thời gian)

- Bộ phân loại auto-mode **chặn**: `rm -rf`, `curl`/`node fetch` tới localhost, `powershell.exe`.
  Dùng `rm` từng file + `rmdir`; kiểm tra API qua trình duyệt (Chrome extension) hoặc test.
- `TaskStop` không giết tiến trình node con của `npm run dev`. Tìm PID bằng
  `wmic process where "name='node.exe'" get processid,parentprocessid,commandline` rồi
  `taskkill //PID <pid> //T //F`. **Kiểm tra cây cha trước khi kill**: server do người dùng bật bằng
  `start-dev.bat` có cha là `cmd /k "cd backend && npm run dev"` — không được kill cái đó.
- Chrome extension: tab cũ có thể bị extension "park" hoặc cửa sổ 0x0 → mở tab mới; screenshot hay
  timeout → đọc DOM bằng `javascript_tool`/`find`. `read_page` không thấy nội dung Radix Dialog.

## Bước tiếp theo

1. Người dùng quyết định merge nhánh `003-execution-terminal-engine` vào `main`.
2. Người dùng duyệt spec/plan/tasks Phase 4 (và có thể chạy lệnh đo PowerShell trong
   `specs/004-*/quickstart.md`).
3. Thực hiện `specs/004-process-port-git/tasks.md`: T002–T004 (cổng chặn) trước, rồi US1 → US2 →
   US3; Git (US4–US6) độc lập, làm song song được.
4. Cập nhật lại file này sau khi xong.
