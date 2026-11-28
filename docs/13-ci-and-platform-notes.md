# 13 — CI và ghi chú nền tảng

Cập nhật: 2026-11-28 · Nguồn: `docs/STATUS.md`, `docs/06-risk-register.md` (R2, R3, R4, R12), `specs/001-developer-workspace-portal/{tasks,quickstart}.md`, code `packages/host`, `apps/web/playwright.config.ts`, `.github/workflows/ci.yml`.

Tài liệu này thay thế bản cũ (WP-E của sản phẩm Windows trước đây): các API `allowOnce`, launcher editor tùy chỉnh, `ProcessIdentity` helper, `win32/signaller.ts` và PTY của bản cũ **không còn trong checkout hiện tại** nên đã bỏ. Chỉ giữ khảo sát hành vi Windows (§3) vì đó là sự kiện về hệ điều hành.

## 1. Môi trường và trạng thái xác minh

- Máy phát triển: Ubuntu 26.04, Node.js `22.22.1`, npm `9.2.0`; Chrome hệ thống cho e2e (`PLAYWRIGHT_CHANNEL=chrome`).
- **Linux**: typecheck, lint, vitest, build, Playwright được chạy cục bộ trên Ubuntu (số liệu ở `docs/STATUS.md`).
- **Windows**: chưa có lần chạy nào trên checkout hiện tại. Mọi số liệu Windows trong §3 đến từ sản phẩm cũ (Windows 10 Pro 19045, Node 24.11.0).
- **CI**: `.github/workflows/ci.yml` **chưa chạy thật** (chưa đẩy lên GitHub). Đã kiểm: YAML hợp lệ (parse bằng `js-yaml`), các lệnh/đường dẫn khớp `package.json`. Chưa kiểm: hành vi runner, cache npm/Playwright, kết quả Windows.

## 2. Host theo nền tảng (code hiện tại)

`HostPlatform = 'linux' | 'win32'` (`packages/host/src/host.ts`).

| Thành phần | Linux | Windows |
|---|---|---|
| `NodeProcessDriver` (spawn, `detached`, tee log) | Có; `detached: true`, kill cả process group (`process.kill(-pid)`, SIGTERM → SIGKILL), đọc `startTicks` từ `/proc` | Có (code); `detached: false`, kill bằng `taskkill /PID <pid> /T /F` (force, không graceful). Chưa kiểm chứng |
| `LinuxProcessInspector` / `ProcessTerminator` | Đọc `/proc/<pid>/stat`, kiểm identity trước từng tín hiệu | `UnsupportedPlatformError` → route `501` |
| `LinuxPortInspector` | `/proc/net/tcp{,6}` + map inode→pid, `isAvailable` bằng bind thử | `UnsupportedPlatformError` → `501` |
| Monitoring (metric hệ thống) | `/proc`, `os` | Nguồn không đọc được → `unavailable`/`last-known` (không bịa số); chưa kiểm |
| `FileSystemGuard`, Git CLI | Có | Có (code); test dùng symlink/mode POSIX nên chưa kiểm |
| `secret.key` | `0600` (thư mục `0700`), `chmodSync` | Bỏ `chmod`, dựa vào ACL thư mục `%APPDATA%` |
| PTY (US3) | **Chưa triển khai** | **Chưa triển khai** |

Ràng buộc PTY: cần `@lydell/node-pty` (native, prebuild theo nền tảng) + `xterm.js`; đang chờ duyệt dependency nên chưa có `packages/host/src/terminal`, route/WebSocket terminal hay job PTY trong CI. Khi triển khai, `npm ci` phải chạy trên chính nền tảng đích và test PTY thật chạy trên Ubuntu (xem `tasks.md` T032–T037).

## 3. Khảo sát kill graceful trên Windows (lịch sử, còn đúng về hành vi OS)

Đo trên sản phẩm cũ; chưa lặp lại với code hiện tại. Phương pháp: target Node lắng nghe `SIGINT/SIGBREAK/SIGTERM/SIGHUP` và ghi file; cha spawn theo từng chế độ rồi áp phương pháp dừng nhẹ.

| Chế độ spawn | `taskkill /T` (không `/F`) | `CTRL_BREAK` qua process group | `process.kill` |
|---|---|---|---|
| Không detached (dùng chung console) | Bị từ chối, sống | Lỗi 87 (không có `CREATE_NEW_PROCESS_GROUP`) | Chết ngay, handler không chạy |
| Detached (không console) | Bị từ chối | `AttachConsole` lỗi 6 | Chết, handler không chạy |
| `cmd /c` detached (node có console ẩn riêng) | Node nhận SIGHUP, chạy handler; exit code taskkill 255 nhưng stdout có `SUCCESS` | — | — |
| Ứng dụng GUI | Thành công (WM_CLOSE) | — | — |

Kết luận: (1) `CTRL_BREAK` không dùng được; `CTRL_C_EVENT` đi theo console nên sẽ trúng cả backend. (2) `taskkill /T` không `/F` chỉ hiệu quả khi cây có cửa sổ/console riêng. (3) Exit code taskkill không đáng tin; tín hiệu đúng là stdout có dòng `SUCCESS`. (4) Với `shell`/`.cmd`, detached trên Windows làm mất output (pipe và tee đều rỗng), nên **không thể vừa có output vừa graceful**: mặc định không detached, kill = force (đúng như `runner.ts` hiện tại). Graceful thật chỉ có trên Linux (SIGTERM → SIGKILL). Rủi ro R2 (kill cây không sạch trên Windows) vẫn mở cho tới khi có test thật.

## 4. Test theo nền tảng

Vitest có 3 project (`vitest.config.ts`): `packages` (`packages/*/test`), `server` (`apps/server/test`), `web` (jsdom, `apps/web/test`).

**Độc lập nền tảng (chạy được trên Windows và là cổng chặn của CI Windows):** `packages/core`, `packages/storage` (test mode `0600` của `secret.key` đã guard `process.platform !== 'win32'`), `apps/web/test`, `apps/server/test/analytics/config.test.ts`.

**Phụ thuộc Linux, hiện CHƯA có guard `process.platform`** (đề xuất guard/skip trước khi coi Windows là mục tiêu CI; chưa sửa test):

| Vùng | Phụ thuộc |
|---|---|
| `packages/host/test/process/{inspector,runner,terminator}.test.ts` | `/proc/<pid>/stat`, SIGTERM/SIGKILL, `node -e` bắt tín hiệu |
| `packages/host/test/ports/inspector.test.ts` | `/proc/net/tcp`, `chmod 000`, symlink `socket:[n]` |
| `packages/host/test/files/guard.test.ts` | `mkfifo`, `chmod`/mode `0750`/`0600`, symlink tới `/etc/passwd` |
| `packages/host/test/git/*`, `packages/modules/test/git/*`, `apps/server/test/git/*` | `GIT_CONFIG_GLOBAL=/dev/null`, script `.sh` + `chmod 0755` |
| `packages/modules/test/{executions,processes,ports,workspaces,workflows,notifications}/*` | process thật, `/proc/<pid>/stat`, SIGKILL dọn dẹp |
| `packages/modules/test/monitoring/system-probe.test.ts` | `/proc/stat` |
| `packages/modules/test/files/{service,editor}.test.ts` | symlink `/etc/passwd`, `chmod`, `#!/bin/sh` |
| `packages/modules/test/profiles/service.test.ts` | chỉ một test có `skipIf(!posix)`, phần còn lại dùng script mode POSIX |
| `apps/server/test/**` (fixture `api-fixture.ts`, `processes`, `ports`, `projects`, `files`, `executions`, `workflows`, `workspaces`) | symlink thoát project, listener TCP thật, process thật |
| `apps/web/e2e/*-real.spec.ts`, `processes-ports*.spec.ts` | server thật + `/proc` (e2e chỉ chạy trên ubuntu) |

Trong CI Windows các suite này chạy ở bước **tham khảo** với `continue-on-error` để thu lỗi thật; kết quả đó không phải bằng chứng hỗ trợ Windows.

Nhạy tải: test host/modules/server dùng process thật và quét `/proc`, đã nới timeout; đừng chạy vitest song song với lượt e2e đầy đủ trên cùng máy.

## 5. CI — `.github/workflows/ci.yml`

Trigger: `push` lên `main`, `pull_request`, `workflow_dispatch`. `permissions: contents: read`; `concurrency` theo workflow + ref, hủy lượt cũ. Node 22 + cache npm, `npm ci`, `CI=1`.

| Job | Chạy trên | Nội dung |
|---|---|---|
| `verify` (matrix) | `ubuntu-latest`, `windows-latest` (`fail-fast: false`, 30 phút, shell bash) | `npm ci` → `npm run typecheck` → `npm run lint` → Linux: `npm test` (vitest toàn bộ); Windows: vitest bước chặn (core, storage, web, config) + bước tham khảo `continue-on-error` (host, modules, server) → `npm run build` |
| `e2e` | `ubuntu-latest` (40 phút) | `npm ci`, cache `~/.cache/ms-playwright`, `npx playwright install --with-deps chromium`, `npm run test:e2e -- --reporter=list,html` với `CI=1`. Khi lỗi upload `apps/web/test-results` và `apps/web/playwright-report` (7 ngày) |

E2E không dùng `PLAYWRIGHT_CHANNEL`; config tự dựng API `7806` + Vite `5186` với data dir tạm, `workers: 1`, `forbidOnly`, `retries: 1` khi `CI`, `reuseExistingServer: false` khi `CI`, timeout mỗi server 30 s. Không có e2e Windows và không có job PTY (US3 chưa có).

Rủi ro cần canh ở lần chạy đầu: (1) vitest Windows bước chặn có thể lộ test độc lập tưởng-như-trung-lập nhưng phụ thuộc POSIX (vd. đường dẫn trong `packages/storage`); khi đỏ thì đưa suite đó sang bước tham khảo hoặc thêm guard; (2) thời gian e2e đầy đủ và test nhạy tải trên runner chia sẻ; (3) cổng 7806/5186 phải trống; (4) vitest Windows cần cwd ổ đĩa HOA (runner `D:\a\...` đáp ứng; local thì `cd` đúng chữ hoa); (5) `%TEMP%` dạng 8.3 (`RUNNER~1`) trên Windows có thể làm lệch so sánh đường dẫn.

## 6. Chạy Linux/WSL/Docker khi không có Ubuntu

- WSL2 Ubuntu: cài Node ≥22 bằng nvm/NodeSource (không dùng Node của Windows), clone vào ext4 của WSL (không dùng `/mnt/c`: chậm, sai quyền `0600`, symlink), `npm ci` trong WSL, rồi `npm test`.
- Docker: `docker run --rm -v "$PWD":/src -w /src node:22 bash -lc "npm ci && npm test"` (không bind-mount từ Windows nếu cần hiệu năng/quyền file đúng).

## 7. Ma trận tính năng × nền tảng

Chú giải: ✔ đã chạy thật · ◐ chỉ phần độc lập nền tảng · ✘ chưa kiểm chứng · — không hỗ trợ.

| Tính năng | Linux | Windows |
|---|---|---|
| Foundation: server loopback/session, migration, contracts, web shell | ✔ | ✘ (ra CI mới biết; phần thuần ◐) |
| US1 Projects/Actions (detect, import, CRUD) | ✔ | ◐ |
| US2 Executions (spawn, hủy cây, retry, log) | ✔ | ✘ (`taskkill /F`) |
| US3 Terminal PTY | — chưa triển khai | — chưa triển khai |
| US4 Processes & Ports | ✔ (`/proc`) | — (`501`) |
| US5 Environments & Git | ✔ | ◐ (resolver thuần; Git/CLI ✘) |
| US6 Workspaces & Workflows | ✔ | ◐ (engine/graph thuần) |
| US7 Monitoring/Files/Backup/Profiles | ✔ | ◐ (monitoring `unavailable`; guard/symlink ✘) |
| `secret.key` quyền `0600` | ✔ | n/a (ACL) |
| E2E Playwright | ✔ (Chrome, Ubuntu) | ✘ (không có trong CI) |
| CI workflow | ✘ chưa chạy thật | ✘ chưa chạy thật |
| WebGL xterm, IME/paste lớn, screen reader thật | ✘ | ✘ |

## 8. Mở / đề xuất

1. Đẩy repo lên GitHub để chạy CI lần đầu; sửa theo kết quả (đặc biệt bước chặn Windows).
2. Thêm guard `process.platform`/`skipIf` hoặc tách thư mục cho test Linux-only (bảng §4) rồi nâng bước tham khảo Windows thành bước chặn.
3. Duyệt dependency `@lydell/node-pty` + `xterm.js` để mở US3; thêm job PTY Ubuntu (và Windows nếu có prebuild).
4. Lặp lại khảo sát §3 với `NodeProcessDriver` hiện tại khi có runner Windows.
