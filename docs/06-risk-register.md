# 06 — Risk Register

| ID | Rủi ro | Xác suất | Tác động | Giảm thiểu | Chủ |
|---|---|---|---|---|---|
| R1 | `@lydell/node-pty` prebuilt không chạy với Node 24/Win (ConPTY) | Thấp-TB | Cao | Spike ở Phase 1 đầu tiên; fallback `node-pty` + build tools hoặc `winpty`; abstraction `PtyFactory` | BE |
| R2 | Kill cây process trên Windows không dọn hết (grandchild, detached) | Cao | Cao | `taskkill /PID /T` + snapshot cây trước khi kill; Job Object qua helper nhỏ nếu cần; test integration với cây process 3 tầng | Host |
| R3 | Backend restart mất stdout của process đang chạy | Cao | TB | Spawn redirect ra file log (tee), re-adopt đọc tiếp từ file; tài liệu hóa giới hạn | BE |
| R4 | PTY session không re-adopt sau restart backend | Cao | TB | Ghi nhận limitation; phương án sidecar `pty-host` (Phase 7) | BE |
| R5 | `node:sqlite` còn "experimental"/API thay đổi | TB | TB | Bọc sau `storage` interface; fallback better-sqlite3 (prebuilt) | BE |
| R6 | Output lớn làm đơ UI/WS | Cao | Cao | Batch 50ms, backpressure, ring buffer, xterm WebGL, virtualization, giới hạn scrollback | FE/BE |
| R7 | Lộ API thực thi lệnh cho trang web độc hại (CSRF/DNS rebinding) | TB | Rất cao | Token+cookie Strict, kiểm Origin/Host, CORS tắt, không bind 0.0.0.0 | BE |
| R8 | Path traversal / symlink thoát root | TB | Cao | `FileSystemGuard` realpath + allowlist root; test fuzz | BE |
| R9 | Port detection khác nhau Win/Linux (netstat/ss/proc) | TB | TB | `PortInspector` adapter: Win `Get-NetTCPConnection`/netstat, Linux `/proc/net/tcp`/`ss`; test riêng | Host |
| R10 | Mất thay đổi Git do thao tác phá hủy | Thấp | Rất cao | Confirm + preview, chặn khi dirty, dùng git CLI nguyên bản, test trên repo tạm | BE |
| R11 | Môi trường thiếu Docker/pwsh/Go/.NET → khó kiểm thử đầy đủ | Cao | TB | Test bằng fake executable/fixture; đánh dấu rõ "partially verified" trong báo cáo | QA |
| R12 | Không có Linux thật để test | Cao | TB | Dùng WSL Ubuntu để chạy test suite Linux; CI matrix GitHub Actions (ubuntu+windows) | QA |
| R13 | Phạm vi quá lớn (15 module) → tiến độ/chất lượng | Cao | Cao | Phase hóa, vertical slice, Definition of Done mỗi module, ưu tiên Phase 1-3 | PM |
| R14 | Lưu secret không an toàn | TB | Cao | AES-GCM at-rest, mask, không export mặc định, không log | BE |
| R15 | Tiến trình zombie/duplicate spawn do double-click/race | TB | TB | Khóa theo (project, action), idempotency key, FSM guard | BE |
| R16 | Windows path/encoding (UTF-8, CP1258) hiển thị sai tiếng Việt | TB | TB | Ép `chcp 65001`/`PYTHONUTF8`/`LC_ALL` khi spawn, decode `TextDecoder` streaming | Host |
| R17 | Toolchain hạn chế (không pnpm/VS Build Tools) | Thấp | Thấp | Dùng npm workspaces, tránh native compile | DevOps |
