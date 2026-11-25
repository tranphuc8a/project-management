# 01 — Product Specification: Developer Workspace Portal

> Trạng thái: Phase 0 (draft chờ duyệt). Nguồn: `prompt.md`. ID `FR-xx` = functional, `NFR-xx` = non-functional.

## 1. Tầm nhìn
Web app local-first, trung tâm điều khiển vòng đời dự án phần mềm trên máy cá nhân: quản lý dự án, build/run/test, terminal PTY thật, process/port, Git, môi trường, workspace, workflow, giám sát.

**Persona chính:** lập trình viên làm việc đa dự án/đa service (Java/.NET/Node/Python/Go/Rust/Docker) trên Windows hoặc Linux.

## 2. Phạm vi (15 module → Functional Requirements)

| ID | Module | Yêu cầu cốt lõi | Acceptance Criteria (rút gọn) |
|---|---|---|---|
| FR-01 | Project | CRUD, import thư mục, auto-detect (Maven/Gradle/Spring, .NET, npm/pnpm/yarn+React/Vue/Next, pip/uv/Poetry+FastAPI/Django, Go, Rust, Docker/Compose), multi-config, multi-module, search/filter/sort/group, favorite/pin, quick actions | AC1: import thư mục Node → gợi ý (không ghi đè) action build/run. AC2: card hiển thị branch, status, ports, last run, Build/Run/Stop. AC3: xóa project không xóa file trên đĩa |
| FR-02 | Action & Execution | Action cấu hình được (cmd+args, cwd, env profile, override, port, timeout, mode, pre/post, success/fail condition, retry, confirm); chạy song song/tuần tự, queue, giới hạn đồng thời, cancel, timeout, retry, history, re-run | AC1: 2 action chạy song song, stdout/stderr tách biệt, exit code lưu. AC2: cancel dọn cả cây process. AC3: state machine Pending→Queued→Starting→Running→Succeeded/Failed/Cancelled/TimedOut, chuyển trạng thái sai bị từ chối |
| FR-03 | Terminal & Output | Output viewer (ANSI, UTF-8/VN, search/regex, pause, autoscroll, wrap, download, scrollback); PTY thật (stdin, Ctrl+C, resize, tabs, split, đặt tên, reconnect, nhớ cwd); tùy biến giao diện | AC1: chạy `vim`/`top`/REPL tương tác được. AC2: 1 triệu dòng output không đơ UI (DOM bị giới hạn). AC3: refresh trình duyệt → reconnect lại session đang chạy |
| FR-04 | Process | Liệt kê process quản lý (PID, PPID, cmd, project, execution, CPU, RAM, uptime), stop/restart/kill, process tree, orphan detect, khôi phục tracking sau restart backend | AC1: kill cây process hoạt động trên cả Win/Linux. AC2: không kill process ngoài quản lý nếu thiếu xác nhận |
| FR-05 | Port | Scan TCP, check available, map port→process, phát hiện xung đột trước khi start, gợi ý port thay thế, mở URL, kill managed process chiếm port | AC1: start action với port bận → cảnh báo + gợi ý port |
| FR-06 | Git | clone/import/link, remotes, fetch/pull/push, checkout, branch CRUD, merge/rebase, stash, commit, reset, revert, cherry-pick; log, graph, file changes, diff, ahead/behind, conflict | AC1: thao tác phá hủy cần xác nhận. AC2: không bao giờ mất thay đổi chưa commit âm thầm |
| FR-07 | Environment | Profile (Dev/Test/Staging/Prod/Custom), vars, env files, args, JVM/Node/.NET opts, kế thừa, override, validate required, mask secret, history, so sánh; import/export .env/JSON/YAML/properties | AC1: precedence rõ ràng (§4). AC2: đổi env không ảnh hưởng process đang chạy |
| FR-08 | Workspace | Nhóm project, env chung + override, group actions (Start/Stop/Restart/Build/Test All), dependency graph, topo order, song song độc lập, readiness/health/timeout, stop ngược thứ tự | AC1: start đúng thứ tự phụ thuộc. AC2: lỗi một phần vẫn thấy service đã lên |
| FR-09 | UI Profile | Profile ứng dụng (workspace mặc định, favorites, layout, env, terminal theme, shortcuts); CRUD/switch/import/export | AC: đổi profile không làm hỏng cấu hình khác |
| FR-10 | Terminal Profile | Cmd, PowerShell, pwsh, Git Bash, WSL, Bash, Zsh, Fish, Docker exec, SSH; executable/args/cwd/env/startup/theme/project | AC: profile tách khỏi session; shell không tồn tại bị đánh dấu unavailable |
| FR-11 | Workflow | DAG: tuần tự/song song/điều kiện/phụ thuộc/retry/timeout/failure handling/cancel/output passing/template/history; visual builder + trạng thái node + log | AC: workflow mẫu 9 bước chạy đúng thứ tự, node song song chạy đồng thời |
| FR-12 | Dashboard | Widget (projects, running, executions, processes, ports, CPU/RAM/disk, recent/failed, favorites, workspaces); realtime; crash/threshold alerts; analytics (build duration, success rate, …) | AC: số liệu khớp process/port thực |
| FR-13 | File Explorer/Editor | Duyệt, tìm, sửa text, syntax highlight (JSON/YAML/XML/ENV/properties), diff, phát hiện thay đổi, backup trước khi sửa, mở IDE ngoài (VS Code/IntelliJ/VS…) | AC: path traversal bị chặn; mỗi lần ghi tạo backup |
| FR-14 | Notification | Build/test fail, crash, port conflict, workflow done, health fail, git fail, threshold; in-app + desktop + history + severity + per-project | AC: crash process → notification trong ≤2s |
| FR-15 | Import/Export/Backup | Export project/workspace/action/env/terminal profile/workflow, backup/restore, bundle JSON/ZIP; **không** kèm secret trừ khi opt-in | AC: backup→restore khôi phục đủ; export mặc định không chứa secret |

## 3. Non-functional Requirements
- **NFR-01 Bảo mật:** bind localhost, token phiên, kiểm Origin, validate path, mask secret, xác nhận thao tác phá hủy.
- **NFR-02 Hiệu năng:** UI không đơ khi output ≥ 10k dòng/s; WS batching ≤ 50ms; cold start backend < 2s.
- **NFR-03 Độ tin cậy:** process sống qua refresh/đóng browser; backend restart → phát hiện & re-adopt/đánh dấu orphan; sự kiện WS khôi phục theo `seq`.
- **NFR-04 Tài nguyên:** giới hạn concurrent executions, buffer, retention log cấu hình được.
- **NFR-05 Cross-platform:** Windows + Linux có test riêng; macOS mở rộng được.
- **NFR-06 UX:** design system duy nhất, a11y WCAG AA contrast, command palette `Ctrl/⌘+K`, responsive ≥ 1024px là mục tiêu chính (tối thiểu 768px dùng được).
- **NFR-07 Khả mở rộng:** action type, terminal profile, framework detector là plugin-like registry.

## 4. Quy tắc ưu tiên biến môi trường (thấp → cao)
1. Biến hệ thống (process.env của backend, lọc allowlist/denylist cho secret backend)
2. Biến project (mặc định)
3. Env profile cha (kế thừa) → env profile được chọn
4. Biến workspace (shared) + override theo project trong workspace
5. File env (`.env`) của profile theo thứ tự khai báo
6. Override của action (cao nhất)

Biến được resolve **tại thời điểm spawn** và snapshot vào Execution; đổi sau đó không tác động process đang chạy.

## 5. Giả định & quyết định (ghi nhận)
- A1: Một người dùng/một máy; không multi-tenant.
- A2: Docker/WSL/SSH là tùy chọn — tính năng liên quan degrade gracefully nếu thiếu (máy hiện tại: không có docker, pwsh; có WSL Ubuntu).
- A3: Không có remote access ở v1.
- A4: Git qua CLI `git` (giữ hành vi gốc), không dùng thư viện Git thuần JS.

## 6. Ngoài phạm vi v1
Remote/multi-user, macOS verified, plugin marketplace, Kubernetes, CI/CD cloud.
