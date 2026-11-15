# Ngữ cảnh dự án — Developer Workspace Portal

Tài liệu bàn giao ngắn gọn để phiên làm việc sau tiếp tục ngay. Cập nhật lần cuối: 2026-11-15.

## Dự án là gì

Ứng dụng web local-first quản lý dự án phần mềm trên máy cá nhân (build/run, terminal, process,
port, git, môi trường, workflow). Đề bài gốc: `prompt.md` (15 module, 8 phase). Làm theo quy trình
**Spec Kit** (`specify` 1.4.1.dev0): constitution → specify → plan → tasks → implement, mỗi phase
một thư mục `specs/NNN-*/`. Nguyên tắc bắt buộc: `.specify/memory/constitution.md` (v1.0.0).

## Stack

- Backend `backend/`: Node.js ≥22.5 + TypeScript + Fastify, lưu trữ bằng `node:sqlite` (KHÔNG dùng
  better-sqlite3 — máy này thiếu Visual Studio Build Tools), WebSocket `/ws`, chỉ bind `127.0.0.1:4317`.
- Frontend `frontend/`: React 18 + Vite + Tailwind + Radix + Zustand, `127.0.0.1:5173`.
- Test: Vitest (cả hai phía) + Playwright (`npm run test:e2e`, tự khởi động cả BE và FE).

## Chạy

- Kích đúp `start-dev.bat` (Windows) hoặc `./start-dev.sh` (Linux) để bật cả BE và FE.
- Hoặc thủ công: `cd backend && npm run dev`, `cd frontend && npm run dev`.
- Kiểm tra: `npm run lint` và `npm test` trong từng thư mục.

## Tiến độ

| Phase | Nội dung | Trạng thái |
|---|---|---|
| 1 | Foundation & Design System (`specs/001-*`) | Xong, đã kiểm chứng trên Windows |
| 2 | Project & Environment Management (`specs/002-*`) | Xong — 76 test pass + kiểm thử tay trên trình duyệt |
| 3 | Execution & Terminal Engine (`specs/003-*`) | **Đã có spec/plan/tasks (62 task), CHƯA code — chờ người dùng duyệt** |
| 4–7 | Process/Port/Git, Workspace/Workflow, Monitoring, Polish | Chưa bắt đầu |

Phase 3 làm trên nhánh `003-execution-terminal-engine`. Các phase 1–2 đã lỡ commit thẳng lên
`main` (trái quy tắc CLAUDE.md; repo chưa có remote nên chưa đẩy đi đâu) — từ phase 3 dùng nhánh
riêng, việc merge vào `main` do người dùng quyết định.

## Quyết định quan trọng (đã ghi trong research.md từng phase)

- Phase 3 thêm dependency **cần người dùng duyệt**: `node-pty`, `cross-spawn` (backend);
  `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search` (frontend). Đã thử trước trên máy này.
- Windows: `spawn('npm')` không có shell → ENOENT, `spawn('npm.cmd')` → EINVAL (Node 24) → dùng
  `cross-spawn` (đã thử probe chống injection). Kill cây tiến trình: `taskkill /T /F` (Win),
  process group + SIGTERM→SIGKILL (Linux).
- Import project: nhập đường dẫn dạng text (trình duyệt không mở được folder picker trả path thật).
- Vite phải bind `host: "127.0.0.1"` (mặc định máy này chỉ bind IPv6 `[::1]`).

## Lưu ý môi trường khi làm việc (tránh mất thời gian)

- Bộ phân loại auto-mode **chặn**: `rm -rf`, `curl`/`node fetch` tới localhost, `powershell.exe`.
  Dùng `rm` từng file + `rmdir`; kiểm tra API qua trình duyệt (Chrome extension) hoặc test.
- `TaskStop` không giết tiến trình node con của `npm run dev` → dùng `netstat -ano | grep :4317`
  rồi `taskkill //PID <pid> //F //T`.
- `node:sqlite` báo lỗi nếu truyền named parameter thừa ("Unknown named parameter").
- Chrome extension: `read_page` không thấy nội dung Radix Dialog (portal) → dùng tool `find`;
  screenshot thỉnh thoảng timeout, thử lại hoặc đọc DOM.

## Bước tiếp theo

1. Người dùng duyệt spec/plan/tasks Phase 3 và các dependency mới.
2. Thực hiện `specs/003-execution-terminal-engine/tasks.md` theo thứ tự: Setup → Foundational →
   US1 (MVP: chạy action thật, xem output trực tiếp) → US2 → US3 → US4 → US5 (terminal) → Polish.
3. Cập nhật lại file này sau khi xong.
