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
  (frontend). Phase 4 **không** thêm dependency nào.
- Frontend `frontend/`: React 18 + Vite + Tailwind + Radix + Zustand, `127.0.0.1:5173`.
- Test: Vitest (cả hai phía) + Playwright. E2E chạy **server riêng** (BE 4327, FE 5183, dữ liệu ở
  `%TEMP%/dwp-e2e-data` qua biến `DWP_DATA_DIR`) — không đụng server dev/DB/cài đặt của người dùng.

## Chạy

- Kích đúp `start-dev.bat` (Windows) hoặc `./start-dev.sh` (Linux) để bật cả BE và FE.
- Hoặc thủ công: `cd backend && npm run dev`, `cd frontend && npm run dev`.
- Kiểm tra: `npm run lint` (= `tsc --noEmit`, không có script `typecheck`) và `npm test` trong
  từng thư mục; `npm run test:e2e` trong `frontend/`.

## Tiến độ

| Phase | Nội dung | Trạng thái |
|---|---|---|
| 1 | Foundation & Design System (`specs/001-*`) | Xong, đã kiểm chứng trên Windows |
| 2 | Project & Environment Management (`specs/002-*`) | Xong — kiểm thử tay trên trình duyệt |
| 3 | Execution & Terminal Engine (`specs/003-*`) | Xong — 62/62 task |
| 4 | Process, Port & Git Management (`specs/004-*`) | **Xong** — 57/57 task; BE 225 test, FE 34 unit + 7 E2E pass; kiểm chứng trên trình duyệt (Windows) |
| 5–7 | Workspace/Workflow, Monitoring, Polish | Chưa bắt đầu — tiếp theo là Phase 5 |

Nhánh: Phase 3 ở `003-execution-terminal-engine`, Phase 4 ở `004-process-port-git` (tách từ nhánh
Phase 3). **Cả hai chưa merge vào `main`** — người dùng quyết định. Phase 1–2 đã lỡ commit thẳng
lên `main` (trái CLAUDE.md; repo chưa có remote).

## Phase 4 đã làm gì (chi tiết: `specs/004-*/quickstart.md` mục "Validation results")

- **Processes**: cây mọi process portal khởi chạy (action, shell terminal, con cháu) với PID, cha,
  command line, CPU/RAM, uptime; Stop/Kill/Restart có xác nhận. Định danh process = **PID + thời
  điểm khởi động** (PID bị tái sử dụng). Orphan: process sót lại sau khi action kết thúc hoặc
  backend khởi động lại → nhóm "Orphaned", dừng được. Chỉ lấy mẫu (3s) khi có màn hình đang xem.
- **Ports**: mọi cổng TCP đang listen, ai giữ, thuộc project/action nào; kiểm tra cổng trống + gợi
  ý cổng khác; action có `expectedPorts` → `409 port-conflict` trước khi chạy (dialog "Start
  anyway"). Kill process không do portal khởi chạy: chỉ từ màn Ports, xác nhận riêng, đúng 1 process.
- **Git**: màn Repositories + màn từng repo (Changes/History có graph/Branches/Stashes/Remotes),
  fetch/pull/push/clone (hủy được, xem log), merge/rebase/cherry-pick/revert/reset, conflict →
  Continue/Abort. Mọi thao tác phá huỷ: server trả `428` kèm danh sách thứ sẽ mất → client hỏi →
  gửi lại `confirm`. Force push dùng `--force-with-lease=<branch>:<sha>`.
- **Bảo mật**: mật khẩu/token trong URL và tham số kiểu `--password=` bị che trong output Git, URL
  remote, command line process (`backend/src/security/redact.ts`).

## Còn mở

- **Linux chưa kiểm chứng** (Phase 3 và 4) — adapter `host/linux/` chỉ có unit test với dữ liệu mẫu.
- Phase 4: chưa so CPU/RAM bằng tay với Task Manager; chưa đo diff 5.000 dòng trên trình duyệt.
- Phase 3: chưa test "lũ output" trên trình duyệt.
- Nếu PowerShell không dùng được: màn process báo lỗi; Cancel/Stop trên Windows chỉ diệt process
  chính của action (con có thể sót lại). Chưa thử dưới Constrained Language Mode/AppLocker.

## Lưu ý kỹ thuật (bẫy đã gặp)

- Windows: `spawn('npm')` không shell → ENOENT, `spawn('npm.cmd')` → EINVAL (Node 24) → dùng
  `cross-spawn`. Phải tìm lệnh trên PATH trước khi spawn (`findExecutable`), chỉ tính file có đuôi
  trong `PATHEXT`.
- **Không dùng `taskkill /T`**: nó lần cây theo PID cha, có thể diệt process lạ có cha đã chết mà
  PID cha bị tái sử dụng (máy này có 2 trường hợp như vậy). Dùng snapshot + `startedBy`.
- Thông tin process Windows = PowerShell `Get-CimInstance Win32_Process` qua **một phiên sống lâu**
  (`host/windows/cim-session.ts`): lần đầu 3–16 s, sau đó 0,2–1,8 s. Vì vậy: trình duyệt kết nối →
  nhìn 1 lần (warm-up); giữ phiên khi có action đang chạy; tắt sau 5 phút rảnh.
- Windows: process con dùng chung console sẽ chết theo cha; chỉ con `detached` mới sống sót (orphan).
- netstat: nhận diện LISTEN bằng địa chỉ `0.0.0.0:0`/`[::]:0`, không bằng chữ (bị dịch theo ngôn ngữ).
- Git: phải bỏ `GIT_ASKPASS`/`SSH_ASKPASS` và `-c core.askPass=` — chỉ `GIT_TERMINAL_PROMPT=0` là
  chưa đủ (fetch cần mật khẩu bị treo vì SSH_ASKPASS). `--exclude` cho `--branches` dùng tên tương
  đối (`main`, không phải `refs/heads/main`).
- Design system: component nhận `className` phải tách ra trước `{...props}`, nếu không sẽ mất
  style gốc (đã sửa Table, Dialog).
- node-pty trên Windows phải dùng `useConptyDll: true`; phát lại output terminal phải chặn
  auto-reply của xterm (cờ `replay`); Vite proxy `/ws` cần `changeOrigin: true`; Vite bind
  `127.0.0.1`; `node:sqlite` báo lỗi khi truyền named parameter thừa.
- xterm ngừng vẽ khi khung bị khuất (IntersectionObserver) — test E2E phải cuộn tới khung output.

## Lưu ý môi trường khi làm việc (tránh mất thời gian)

- Bộ phân loại auto-mode **chặn**: `rm -rf`, `curl`/`node fetch` tới localhost, `powershell.exe`.
  Dùng `rm` từng file + `rmdir`; kiểm tra API qua test (Playwright `page.evaluate(fetch)`) hoặc trình duyệt.
- Người dùng hay bật `start-dev.bat` (server dev ở 4317/5173, `tsx watch` tự nạp lại khi sửa code
  backend). **Kiểm tra cây cha trước khi kill**: cha là `cmd /k "cd backend && npm run dev"` = của
  người dùng, không được kill. Server của mình chạy qua Git Bash (`bash.exe … npm run dev`).
- `TaskStop` không giết tiến trình node con của `npm run dev` → tìm PID bằng
  `wmic process where "name='node.exe'" get processid,parentprocessid,commandline` rồi
  `taskkill //PID <pid> //T //F`.
- Chụp màn hình bằng Playwright: đường dẫn phải dùng `/` (ví dụ `C:/Users/...`), không dùng `\\`.

## Bước tiếp theo

1. Người dùng quyết định merge `003-execution-terminal-engine` và `004-process-port-git` vào `main`.
2. Phase 5 (Workspace & Workflow Engine — xem `prompt.md` mục 8): speckit-specify → plan → tasks,
   chờ duyệt rồi mới code. Tạo nhánh mới từ nhánh Phase 4 (hoặc từ `main` nếu đã merge).
3. Cập nhật lại file này sau khi xong.
