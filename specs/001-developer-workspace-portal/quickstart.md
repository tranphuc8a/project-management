# Quickstart và kiểm chứng — Developer Workspace Portal

Cập nhật: 2026-11-28. Hướng dẫn cài/chạy trên Ubuntu và Windows, lệnh kiểm chứng, ràng buộc bảo mật, ràng buộc PTY native và các giới hạn đã đo. Chi tiết nền tảng/CI: `docs/13-ci-and-platform-notes.md`; trạng thái từng US: `docs/STATUS.md`.

Hiện trạng: foundation và US1, US2, US4, US5, US6, US7 đã triển khai; **US3 (terminal PTY thật) CHƯA triển khai** (xem "Ràng buộc PTY native"). Chỉ Ubuntu/Linux được kiểm chứng đầy đủ; Windows chưa.

## Yêu cầu

- Ubuntu (đã kiểm chứng trên 26.04, Node `22.22.1`) hoặc Windows (chỉ một phần, xem bên dưới).
- Node.js `>=22` (khuyến nghị `>=22.13`: `node:sqlite` không cần cờ; hiện vẫn phát `ExperimentalWarning`) và npm.
- Git (tính năng repository, test fixture). Công cụ project tùy chọn (Java, Python, Go, Rust, Docker, .NET) chỉ cần khi thử đúng loại project; thiếu thì UI báo "không khả dụng".
- Chrome hệ thống hoặc Chromium của Playwright cho e2e.

## Cài và chạy

Ubuntu và Windows (PowerShell/cmd/Git Bash) dùng cùng lệnh, từ thư mục gốc repo:

```bash
npm install
npm run dev
```

`npm run dev` (`scripts/dev.mjs`) khởi động song song API (`tsx watch`) và Vite. Mở `http://127.0.0.1:5180/`; API ở `127.0.0.1:7800`, Vite proxy `/api` và `/ws` sang API. Có thể dùng `./start.sh` (Linux) hoặc `start.bat` (Windows): tự `npm install` lần đầu rồi gọi `scripts/dev.mjs` — **mặc định chạy bản production** (build khi thiếu/cũ rồi `vite preview`, mượt hơn nhiều); `./start.sh --dev` chạy Vite dev có HMR, `--rebuild` ép build lại. Gallery `/_ds` chỉ có khi dev hoặc `VITE_DS=1`.

Ghi chú theo nền tảng:

- **Ubuntu**: đầy đủ tính năng (process, port, thực thi, Git, Files, Backup, Workspaces/Workflows). Dữ liệu mặc định ở `~/.local/share/dev-workspace-portal`.
- **Windows**: API, UI, project/action/thực thi qua `taskkill /T /F`, env, Git, Files, Backup chạy theo thiết kế nhưng **chưa kiểm chứng**; Processes và Ports trả `501` (`UnsupportedPlatformError`) vì driver chỉ có cho Linux. Dữ liệu mặc định ở `%APPDATA%\dev-workspace-portal`. Chạy trong thư mục có chữ ổ đĩa HOA (vd. `C:\...`) để tránh lỗi nạp module kép của vitest. Không dùng chung `node_modules` giữa Windows và WSL.

## Biến môi trường (`apps/server/src/config.ts`, `apps/web/vite.config.ts`)

| Biến | Mặc định | Ý nghĩa / ràng buộc |
|---|---|---|
| `DWP_PORT` | `7800` | Cổng API, số nguyên 1–65535. Vite cũng đọc để proxy. |
| `DWP_WEB_PORT` | `5180` | Cổng Vite (`strictPort`); API chấp nhận Host/Origin của cổng này. |
| `DWP_DATA_DIR` | Linux `~/.local/share/dev-workspace-portal`; Windows `%APPDATA%\dev-workspace-portal` | Thư mục dữ liệu; rỗng thì lỗi khởi động. Chứa `app.db`, `secret.key`, `logs/`, `backups/`, `file-backups/`. |
| `DWP_DEV_UI_PORTS` | rỗng | Danh sách cổng UI dev bổ sung, phân tách bằng dấu phẩy; được thêm vào tập cổng Host/Origin hợp lệ. |
| `DWP_MAX_CONCURRENT_EXECUTIONS` | `16` | Số execution chạy đồng thời; nguyên 1–64; vượt thì xếp hàng. |
| `DWP_METRICS_INTERVAL_MS` | `30000` | Chu kỳ lấy mẫu metric; `0` = tắt; ngược lại nguyên từ `1000` đến `86400000`. |
| `DWP_LOG_LEVEL` | `info` | Mức log Fastify. |
| `VITE_DS` | — | `1` bật gallery `/_ds` ngoài dev. |

Giá trị sai làm server dừng khi khởi động kèm thông báo rõ biến nào sai. Chỉ e2e dùng thêm `DWP_E2E_DATA_DIR` và `PLAYWRIGHT_CHANNEL`.

## Kiểm chứng tự động

Từ thư mục gốc:

```bash
npm run typecheck
npm run lint
npm test                # vitest: packages, server, web (jsdom)
npm run build
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

- `npm test` chạy tất cả project vitest (`packages/*/test`, `apps/server/test`, `apps/web/test`). Trên Windows chỉ các suite độc lập nền tảng mới có ý nghĩa (xem `docs/13-ci-and-platform-notes.md` §2).
- E2E: `PLAYWRIGHT_CHANNEL=chrome` dùng Chrome hệ thống; không đặt thì dùng Chromium của Playwright (`npx playwright install --with-deps chromium`). Config (`apps/web/playwright.config.ts`) dựng **API + Vite cô lập**: API `7806`, Vite `5186`, data dir tạm `mkdtemp` (`DWP_E2E_DATA_DIR`), không chạm dữ liệu thật. Đổi cổng bằng `DWP_PORT`/`DWP_WEB_PORT`. `workers: 1` vì mọi spec dùng chung một API/DB (spec restore thay cấu hình toàn cục); khi `CI` có giá trị thì `forbidOnly` và `retries: 1`, và không tái dùng server đang chạy.
- **Đừng chạy hai lượt e2e cùng lúc** (cùng cổng 7806/5186) và đừng chạy vitest song song với e2e trên máy yếu: các test process/thực thi nhạy tải.
- CI: `.github/workflows/ci.yml` (verify ubuntu + windows; e2e ubuntu). Chưa từng chạy thật trên GitHub.

## Ràng buộc bảo mật

- API chỉ lắng nghe `127.0.0.1` (không cấu hình được); không có token cố định.
- Mọi request phải có `Host` là loopback (`127.0.0.1`, `localhost`, `[::1]`) với cổng thuộc `{DWP_PORT, DWP_WEB_PORT, DWP_DEV_UI_PORTS}`; sai → `403 FORBIDDEN`. Nếu có `Origin` thì phải đúng `http://` + loopback + cổng cho phép, nếu không `403`.
- Trừ `GET /api/v1/health` và `POST /api/v1/session`, mọi route cần cookie `dwp_session` (ngẫu nhiên 32 byte, `httpOnly`, `sameSite=strict`, `secure=false` vì HTTP cục bộ). Session lưu trong bộ nhớ: restart backend → `401`, client tự `POST /session` một lần rồi thử lại.
- Secret env mã hóa AES-256-GCM bằng `<DWP_DATA_DIR>/secret.key` (32 byte, quyền `0600` trên Linux; thư mục `0700`). Xem secret là thao tác có audit; export mặc định không chứa secret; che secret trong snapshot lệnh/log.
- `FileSystemGuard`: chỉ trong root cho phép, chặn `..`, symlink thoát root, fifo; `.git` chỉ đọc; không bao giờ phục vụ `app.db`, `secret.key`, logs. Dừng process: không bao giờ kill pid ≤2, backend, hay tổ tiên của backend; unmanaged cần `acknowledged:true`.
- Đừng mở cổng API ra mạng (reverse proxy/port-forward) — mô hình bảo mật giả định chỉ người dùng cục bộ.

## Ràng buộc PTY native (US3 chưa triển khai)

- Terminal thật (T032–T037) cần `@lydell/node-pty` (native, có prebuild theo nền tảng) và `xterm.js` ở web. **Chưa thêm** vì đang chờ duyệt dependency; hiện không có route terminal, WebSocket terminal hay màn `/terminals` thật.
- Khi triển khai: kiểm tra prebuild cho linux-x64 và win32 (ConPTY), `npm ci` phải chạy trên chính nền tảng đích, test PTY cần Ubuntu thật (input, resize, Ctrl+C, refresh/reconnect). Session PTY không sống sót khi restart backend (R4: sidecar `pty-host` là phương án sau).
- Các kịch bản 3 và phần PTY của NFR dưới đây vì thế chưa kiểm chứng được.

## Kịch bản chấp nhận chính

Mỗi kịch bản liệt kê trạng thái hiện tại.

1. Import project tạm được hỗ trợ, xem gợi ý phát hiện, chạy action đã chấp nhận, xem output, dừng. — đã có (e2e thật).
2. Hai action với stdout/stderr khác nhau, hủy một cây process, kiểm tra lịch sử và rerun. — đã có.
3. Terminal thật: nhập, resize, Ctrl+C, reconnect sau refresh. — **chưa (US3)**.
4. Chiếm một cổng, phát hiện xung đột, process unmanaged không bị dừng nếu chưa xác nhận. — đã có (chỉ Linux).
5. Git repo tạm sạch/bẩn; thao tác hủy diệt cần xác nhận, không mất dữ liệu âm thầm. — đã có.
6. Env nhiều tầng, che secret trong UI, log, lịch sử, export mặc định. — đã có.
7. Đồ thị phụ thuộc với một service lỗi: trạng thái một phần, dừng theo thứ tự ngược. — đã có.
8. Workflow script/action có điều kiện, retry, timeout, hủy, truyền output. — đã có.
9. Sửa file được phép, kiểm bản sao trước đó, thử thoát đường dẫn bị từ chối. — đã có.
10. Export cấu hình không secret, kiểm backup không hợp lệ, restore snapshot hợp lệ có xác nhận. — đã có.

## Hiệu năng và UX

- `docs/STATUS.md` chưa ghi số đo cho: 10.000 dòng output/giây, tìm kiếm log đến một triệu dòng (SC-007), khôi phục sau refresh trong 2 giây (SC-008). Coi là chưa kiểm chứng.
- UI: ảnh dark/light × 1280/1024/768 và axe (WCAG 2.0–2.2 A/AA) đã kiểm cho shell và các màn US1–US7 theo `docs/ux-reviews/`; chưa thử screen reader thật.

## Giới hạn đã biết (đo/đã ghi nhận)

- **SC-003**: workspace 5 service hiển thị trạng thái khởi động trong 877–918 ms trên máy đang tải, sát ngưỡng 1000 ms; giới hạn đồng thời mặc định nâng lên 16 để không tự xếp hàng.
- **Chỉ Linux** cho process/port: `LinuxProcessInspector` và `LinuxPortInspector` đọc `/proc` bằng IO đồng bộ (~50–200 ms/lần quét); dashboard/monitoring quét `/proc` mỗi lần gọi. Windows trả `501`. Process `startTicks` null mất lớp chống tái dùng pid (backend từ chối thao tác).
- Execution/run workspace giữ trong bộ nhớ (run workspace 50 gần nhất; `/status` suy ra từ execution nên đúng sau restart); execution đang chạy khi restart → `failed/INTERRUPTED`. Tính "sẵn sàng" của dependency chỉ theo trạng thái execution (chưa health/port check).
- Log execution: JSONL xoay vòng tối đa 5 × 1 MiB mỗi execution; OutputViewer hiển thị tối đa 2000 dòng; log tải về trộn stdout/stderr; chưa có test live-output qua WebSocket thật (e2e mocked chạy đường polling).
- Export cấu hình vẫn kèm giá trị env override không có cờ secret (UI cảnh báo); bảng cấu hình mới phải thêm vào `BACKUP_TABLES`; mọi biến project/action và workspace layer env chưa có UI sửa; một số chuỗi tiếng Anh từ server hiện nguyên văn.
- Windows chưa kiểm chứng; initial JS bundle lớn (822,77 kB minified ở thời điểm foundation; màn Projects đã lazy); backlog UX-7 theo từng báo cáo `docs/ux-reviews/`.

## Backup, restore và `secret.key`

- Backup là snapshot `dwp-config-snapshot` v1 có checksum, ghi vào `<DWP_DATA_DIR>/backups` (`backup-*.json`, `pre-restore-*.json`, quyền `0600`). Export mặc định không có secret; `includeSecrets` cần xác nhận và được audit.
- Restore: xem trước → token một lần → thay thế trong một transaction, tự tạo `pre-restore-*.json`, rollback hoàn toàn khi lỗi; bị chặn khi còn execution đang chạy.
- **`secret.key` là điều kiện để giải mã secret**: mất hoặc thay key = mất toàn bộ secret đã lưu (không khôi phục được). Sao lưu `app.db` cùng `secret.key` ở nơi riêng, quyền hạn chế; snapshot "encrypted" chỉ dùng được với đúng key đó. Không commit/chia sẻ key; ghi chú: restore snapshot không chứa secret thì phải nhập lại secret.
- Muốn bắt đầu sạch: dừng backend, đổi tên hoặc xóa `DWP_DATA_DIR` (sẽ mất project, lịch sử, secret).
