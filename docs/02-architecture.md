# 02 — Architecture

## 1. Hiện trạng
Kiến trúc ban đầu được chốt trên Windows 10, Node 24.11, npm 11, Python 3.12, Java 20, Maven 3.9, Git 2.53 và WSL2 (Ubuntu); thiếu pnpm, Go, .NET, Docker, Rust, sqlite3 và Visual Studio Build Tools nên tránh native compile.

Môi trường làm việc hiện tại (2026-11-25): Ubuntu 26.04, Node.js 22.22.1, npm 9.2.0. Workspace hiện chỉ chứa tài liệu và script khởi chạy, chưa có source code hoặc package manifest; do đó kiến trúc dưới đây là quyết định đã chốt, chưa phải trạng thái triển khai đã xác minh trên Ubuntu.


## 2. So sánh lựa chọn backend

| Tiêu chí | Node.js/TS | Go | .NET |
|---|---|---|---|
| PTY | `@lydell/node-pty` prebuilt (ConPTY/forkpty), không cần compile | `creack/pty` (Unix), ConPTY cần thư viện thêm | `Pty.Net` ít maintain |
| Dùng chung type FE/BE | **Có** (1 repo TS, schema Zod dùng chung) | Không | Không |
| Process tree kill | Cần adapter (taskkill /T, Job Object qua helper; `process.kill(-pgid)`) | Tốt | Tốt |
| Môi trường ban đầu | Có Node 24 | Không có toolchain | Không có SDK |
| SQLite | `node:sqlite` built-in (không native dep) | modernc | EF Core |
| Hệ sinh thái WS/HTTP | Rất tốt | Tốt | Tốt |

**Quyết định:** Node.js + TypeScript (modular monolith). Lý do: PTY prebuilt không cần toolchain C++, chia sẻ contract FE/BE, có sẵn máy dev. **Trade-off:** kill-tree trên Windows phụ thuộc `taskkill /T /F` (hoặc Job Object qua helper nếu không đủ) — đã đưa vào risk register (R2).

## 3. Công nghệ

| Lớp | Lựa chọn | Ghi chú |
|---|---|---|
| Monorepo | npm workspaces (pnpm thiếu) | `packages/*`, `apps/*` |
| Backend | Fastify 5 + `@fastify/websocket` (`ws`) | schema Zod → JSON Schema |
| DB | `node:sqlite` (WAL) + migration SQL thuần | không native dep; fallback better-sqlite3 nếu API thiếu |
| PTY | `@lydell/node-pty` | prebuilt per-platform |
| Contract | `packages/contracts` (Zod) | dùng chung FE/BE |
| Frontend | React 19 + Vite + TypeScript | |
| UI | **Ant Design 6** + `@ant-design/icons` (theme token riêng, dark/light + compact) | xem `08-ux-governance.md`; thay Tailwind/Radix |
| State | TanStack Query (server state) + Zustand (UI/realtime state) | |
| Terminal | xterm.js (+ fit, search, webgl, unicode11 addons) | |
| Editor | CodeMirror 6 (nhẹ hơn Monaco; JSON/YAML/XML/properties) | |
| Workflow graph | `@xyflow/react` | bọc theo antd token |
| Chart | ECharts (sparkline/analytics) | bọc theo antd token |
| Test | Vitest (unit/integration), Playwright (E2E) | |

## 4. Cấu trúc module (modular monolith)

```
apps/
  server/           # Fastify entry, composition root (DI thủ công), WS gateway
  web/              # React SPA
packages/
  contracts/        # Zod schemas: DTO, event envelope, error model
  core/             # domain logic thuần (không I/O): env resolver, command builder,
                    # execution FSM, dep graph, port conflict, workflow planner
  host/             # interfaces + adapters win32/linux: ProcessRunner, ProcessInspector,
                    # ProcessTerminator, PtyFactory, PortInspector, FileSystemGuard,
                    # ShellDetector, ExternalLauncher
  storage/          # SQLite repos + migrations + log store (file)
  modules/          # projects, actions, executions, terminals, processes, ports,
                    # git, environments, workspaces, workflows, monitoring,
                    # files, notifications, backup
```
Quy tắc phụ thuộc: `web → contracts`; `server → modules → core, host, storage → contracts`. `core` không import `host/storage`.

## 5. Mô hình khái niệm (tách bạch)
- **Action** (định nghĩa, persistent) → **Execution** (instance, persistent metadata) → **ManagedProcess** (OS process + cây con, runtime + snapshot) ; **TerminalSession** (PTY, runtime) tách riêng; **TerminalProfile** (cấu hình) tách khỏi session.

## 6. Execution Engine
- `ExecutionScheduler`: hàng đợi ưu tiên + semaphore `maxConcurrent`; khóa theo `(project, action, mode)` chống duplicate spawn.
- `ExecutionFSM` (core, thuần): `Pending→Queued→Starting→Running→{Succeeded|Failed|Cancelled|TimedOut}`; transition table + guard; retry tạo attempt mới, cùng execution.
- `ProcessRunner` spawn bằng `spawn(exe, args[], {shell:false})` (shell chỉ khi action `useShell`), detached process group (Linux: `setsid`; Windows: `taskkill /T` + tracking PID tree), stdout/stderr tách pipe.
- Termination: graceful (SIGTERM / `taskkill /T` không `/F`) → chờ `killGraceMs` → force (SIGKILL / `/F`). Luôn dọn cả cây.
- Output: mỗi execution → `LogStore` (file append, rotate, retention) + ring buffer RAM (N dòng) + phát WS theo batch 50ms với `seq` tăng dần.

## 7. Realtime & phục hồi
- WS `/ws`: envelope `{ v:1, seq, ts, topic, type, data }`. Topics: `execution:{id}`, `terminal:{id}`, `system`, `notifications`.
- Client giữ `lastSeq` mỗi topic; reconnect → gửi `resume {topic, afterSeq}`; server phát từ ring buffer, nếu quá cũ → `snapshot` + đọc tail từ LogStore.
- Terminal PTY: session sống ở backend, buffer scrollback server-side (replay khi reattach).

## 8. Vòng đời khi backend thoát/restart
- **Mặc định:** managed process **tiếp tục chạy** nếu spawn `detached` (Linux/Win). Backend ghi `runtime/processes.json` (pid, startTime, execId, cmdline hash) liên tục.
- Khởi động lại: đọc registry → xác minh PID + startTime + cmdline còn khớp → **re-adopt** (giám sát, kill được, không còn stream stdout trực tiếp — đọc tiếp từ file log nếu redirect) hoặc đánh dấu `Orphan/Lost`. Execution `Running` mà process chết → `Failed (backend-lost)`.
- Tùy chọn per-action: `stopOnBackendExit` (mặc định false).
- PTY không re-adopt được (handle mất) → session đánh dấu `detached/lost`; ghi rõ ở Limitations. *(Có thể nâng cấp bằng sidecar `pty-host` tách tiến trình ở Phase 7 nếu cần.)*

## 9. Bảo mật
- Bind `127.0.0.1`; token ngẫu nhiên sinh mỗi lần chạy (in ra console, nhúng vào URL mở trình duyệt một lần → cookie `SameSite=Strict`, HttpOnly); WS/REST kiểm `Origin` + `Host` (chống DNS rebinding/CSRF).
- Validate path qua `FileSystemGuard` (resolve realpath, nằm trong root được phép: project paths + data dir).
- Secret: field `secret=true` mã hóa-at-rest bằng khóa dẫn xuất từ file khóa trong data dir (DPAPI/Keyring là cải tiến sau); mask khi hiển thị & trong output (substring replace theo danh sách secret của execution).
- Thao tác phá hủy: API yêu cầu `confirm: true`/token xác nhận; UI hiện dialog.
- Không bao giờ kill PID ngoài registry trừ khi request có `acknowledgeUnmanaged: true` do người dùng bấm xác nhận.

## 10. Lưu trữ
- Data dir: `%APPDATA%/dev-workspace-portal` (Win) / `~/.local/share/dev-workspace-portal` (Linux): `app.db`, `logs/exec/<id>.log(.gz)`, `backups/`, `runtime/`.
- Persistent (SQLite): config + history + events. Runtime (RAM + `runtime/*.json`): process registry, terminal sessions, port snapshot, metrics.
- Retention: theo ngày/dung lượng/số execution, job dọn nền.

## 11. Triển khai & startup
`npm run dev` (server + vite proxy); `npm run build` → server phục vụ static web; lệnh `dwp start` mở browser. Docker không bắt buộc.

## 12. Quyết định kiến trúc (ADR rút gọn)
- ADR-1 Node/TS modular monolith (§2).
- ADR-2 `node:sqlite` thay better-sqlite3 để tránh native build trên Windows.
- ADR-3 Git qua CLI để giữ hành vi native.
- ADR-4 Log ra file, SQLite chỉ lưu metadata.
- ADR-5 Process mặc định tồn tại sau backend restart (re-adopt) — tuân nguyên tắc "browser/backend đóng không giết app".
