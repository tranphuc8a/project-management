# 13 — CI & ghi chú nền tảng (WP-E)

Cập nhật: 2026-11-21 · Nguồn: `docs/12-phase3-brief.md` (WP-E), `docs/STATUS.md` (nợ kỹ thuật), `docs/06-risk-register.md` (R2, R3, R12).
Phạm vi: `packages/host/**`, `.github/workflows/ci.yml`, tài liệu này, `apps/server/src/modules/profiles/external-editors.ts`.

## Addendum — môi trường Ubuntu hiện tại (2026-11-25)

- Máy làm việc hiện tại là Ubuntu 26.04, Node.js `v22.22.1`, npm `9.2.0`.
- PowerShell Core `7.6.6` đã được cài để chạy template resolver của Specify; gói LTS được xác minh bằng SHA-256 theo release chính thức.
- Workspace hiện chỉ có tài liệu và script khởi chạy; không có `package.json`, `apps/` hoặc `packages/`. Vì vậy chưa thể chạy test/build Linux trong workspace này.
- Dự án vẫn đặt Windows và Linux/Ubuntu trong phạm vi hỗ trợ v1; trạng thái kiểm chứng Linux trong ma trận bên dưới vẫn là **chưa xác minh**, không suy ra từ việc đang dùng Ubuntu.

## 0. Tóm tắt

| Hạng mục | Kết quả |
|---|---|
| FileSystemGuard "allow once" | Xong. `files.allowOnce(path)` → token dùng-một-lần (TTL), `assertAllowed(p, { onceToken })`, `launcher.openWithCommand(id, path, { allowOnceToken })`. Luồng mở editor ngoài project (`confirm:true`) đã chuyển sang cơ chế này; allowlist root **không** giãn (có test). |
| Lệnh editor tùy chỉnh | Xong ở host (`launcher.registerCommand` / `unregisterCommand` / `openWithSpec`) và service external-editors (`registerCustom`). **Chưa lưu bền, chưa có route** (cần contracts + storage, ngoài vùng của WP-E) — xem §4.4. |
| ProcessIdentity helper | Xong (`serializeProcessIdentity` / `parseProcessIdentity` / `toIdentityToken`). Không đổi API sẵn có. |
| Kill graceful trên Windows | Khảo sát thật (§1). **Khả thi một phần**: hoạt động khi cây process có cửa sổ/console riêng; không khả thi cho process console dùng chung console với backend hoặc DETACHED_PROCESS. Đã cài đặt (taskkill `/T` không `/F`, nhận biết "đã nhận" qua stdout) và có test; mọi trường hợp còn lại fallback `/F`. |
| CI | `.github/workflows/ci.yml` (verify ubuntu+windows, e2e ubuntu). **CHƯA CHẠY THẬT** — chỉ kiểm cú pháp YAML bằng PyYAML + `bash -n` cho script e2e (§3). |
| Nợ phát hiện thêm | `packages/host/test/pty.test.ts` ("scrollback phía server") thất bại sẵn có do điều kiện chờ qua sớm; đã sửa (§5). |

## 1. Kill graceful trên Windows — khảo sát có bằng chứng

### 1.1 Phương pháp
Kịch bản dùng một target Node lắng nghe `SIGINT`/`SIGBREAK`/`SIGTERM`/`SIGHUP`, ghi dòng `got <SIG>` vào file rồi `exit(0)` (nếu bị kill cứng thì file chỉ có dòng `start`). Một process cha Node spawn target theo từng chế độ, đợi 1,5 s, áp một phương pháp "dừng nhẹ", đợi 2 s rồi ghi nhận: còn sống không, handler có chạy không. Máy: Windows 10 Pro 10.0.19045, Node 24.11.0, cha chạy dưới Git Bash.

Phương pháp được thử:
- **A. `taskkill /PID <pid> /T`** (không `/F`): gửi `WM_CLOSE` tới cửa sổ của từng process trong cây.
- **B. `CTRL_BREAK_EVENT` qua process group**: helper PowerShell + P/Invoke (`Add-Type`): `FreeConsole` → `AttachConsole(target)` → `SetConsoleCtrlHandler(NULL, TRUE)` → `GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, <pgid=pid>)`. (`CTRL_C_EVENT` chỉ nhận `pgid=0`, tức MỌI process dùng chung console, gồm cả backend — không thử vì không an toàn, xem 1.3.)
- **C. `process.kill(pid, 'SIGINT')`**: Node trên Windows dịch thành `TerminateProcess`.

Các chế độ spawn (đúng các kiểu mà `NodeProcessRunner` dùng):
`plain` = không detached (dùng chung console của cha) · `detached` = `detached:true` (libuv đặt `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`: không có console) · `cmd` = `cmd /d /s /c "node ..."` không detached (đường `.cmd`/`useShell`) · `cmd-detached` = như `cmd` nhưng `detached:true` (cmd không có console nên node con được cấp **console riêng với cửa sổ ẩn**) · `notepad` = ứng dụng GUI.

### 1.2 Kết quả đo

| Chế độ | A. `taskkill /T` | B. `CTRL_BREAK` | C. `process.kill` |
|---|---|---|---|
| `plain` (console dùng chung) | exit 128, stdout rỗng; stderr: "could not be terminated … can only be terminated forcefully". Sống, handler không chạy | `AttachConsole` được nhưng `GenerateConsoleCtrlEvent` lỗi **87** (child không được tạo với `CREATE_NEW_PROCESS_GROUP` — Node chỉ bật cờ này cùng `DETACHED_PROCESS`). Sống | chết ngay, **handler không chạy** |
| `detached` (không console) | exit 255, stdout rỗng, bị từ chối. Sống | `AttachConsole` lỗi **6** (process không có console) → không thể gửi. Sống | chết, handler không chạy |
| `cmd` (không detached) | exit 128, stdout rỗng, bị từ chối ("child processes still running"). Sống | lỗi 87 như `plain` | chết, handler không chạy |
| `cmd-detached` (node có console ẩn riêng) | **stdout: 2 dòng `SUCCESS: Sent termination signal …` (node và conhost)**; exit **255** (vì cmd gốc không có cửa sổ). Node nhận **SIGHUP**, chạy handler rồi thoát; cây chết sau ~1,8 s | `AttachConsole` lỗi 6 trên cmd gốc | — |
| `notepad` (GUI) | exit 0, stdout `SUCCESS: …`, thoát sau ~0,76 s | — | — |

### 1.3 Kết luận
1. **`CTRL_BREAK` không dùng được**: Node không cho tạo process với `CREATE_NEW_PROCESS_GROUP` mà không kèm `DETACHED_PROCESS` (không có console để attach), và nếu cho phép thì cần một helper native/PowerShell cho mỗi lần kill (PowerShell khởi động 3–15 s trên máy này). `CTRL_C_EVENT` gửi theo console chứ không theo process nên sẽ trúng cả backend và mọi process anh em dùng chung console — loại.
2. **`taskkill /T` không `/F` có giá trị thật** nhưng chỉ khi cây process sở hữu một cửa sổ (GUI) hoặc một console riêng (conhost tạo cửa sổ ẩn): khi đó nó chuyển thành `CTRL_CLOSE_EVENT` (Node: `SIGHUP`) nên chương trình có cơ hội dọn dẹp. Với process console dùng chung console hoặc `DETACHED_PROCESS` thì bị từ chối ngay.
3. **Exit code của taskkill không đáng tin** (255 dù một phần cây đã nhận tín hiệu). Tín hiệu đúng là **stdout có dòng `SUCCESS`** (lỗi nằm ở stderr) — không phụ thuộc ngôn ngữ vì không parse chữ.

### 1.4 Cài đặt (`packages/host/src/win32/signaller.ts`)
`graceful()` chạy `taskkill /PID <root> /T`; trả `true` nếu exit 0 **hoặc** stdout không rỗng ("ít nhất một process đã nhận tín hiệu"). Khi đó terminator chờ tối đa `graceMs` rồi leo thang `/F` cho phần còn sống. Trả `false` (không ai nhận) thì leo thang `/F` ngay, không chờ hết `graceMs` — giữ nguyên hành vi cũ cho trường hợp phổ biến. Test: `packages/host/test/terminator-graceful-win32.test.ts` (cây có console riêng → `graceful:true, forced:false`, handler ghi `SIGHUP`; process không console → `forced:true`, dưới 15 s dù `graceMs=20000`, handler không chạy).

### 1.5 Hệ quả cho thiết kế execution (WP-A) — số liệu bổ sung
Muốn graceful cho process do shell/`.cmd` khởi chạy thì cmd phải `detached` (để node con có console riêng). Đã đo thử với `host.runner.spawn({ useShell:true, detached:true })`:

| Cấu hình | Output đọc được? |
|---|---|
| không detached + pipe | có (`hello-out`, `hello-err`, `late-out`) |
| không detached + tee `redirect` | có (file có `hello-out`, `late-out`) |
| detached + pipe | **mất toàn bộ** |
| detached + tee `redirect` | **file rỗng** |

Nên trên Windows hiện **không thể vừa có output vừa graceful** cho đường shell/`.cmd`: giữ mặc định *không detached* (có output, kill = force) như STATUS đã chốt; graceful chỉ thật cho GUI app, cây có console riêng (vd. backend chạy không console như service/hidden — chưa kiểm chứng đúng kịch bản này), hoặc Linux (SIGTERM). Nếu sau này cần graceful cho shell: sidecar `pty-host` (R4/Phase 7) hoặc wrapper tự định nghĩa tín hiệu dừng qua file/pipe — ngoài phạm vi WP-E.

**Không kiểm chứng:** backend thật chạy không console (service) với child không detached — suy luận từ chế độ `cmd-detached` (cùng điều kiện "child có console riêng") nhưng chưa chạy.

## 2. Chạy test trên Linux

Trạng thái kiểm thử code: **chưa có lần chạy Linux thật nào được ghi nhận** (mọi số liệu trước đây đến từ Windows). Môi trường làm việc hiện tại là Ubuntu 26.04, nhưng workspace hiện không có source/test để xác minh. `isLinux`-only tests (`terminator.test.ts` SIGTERM/SIGKILL, các test `isLinux` khác) trước đây bị `skip` trên Windows (7 skip ở `packages/host`).

### 2.1 CI (khuyến nghị — nguồn sự thật cho R12)
Đẩy lên GitHub: job `verify (ubuntu-latest)` chạy `typecheck` + `eslint` + toàn bộ vitest. Báo cáo JUnit nằm ở artifact `vitest-report-ubuntu-latest`.

### 2.2 WSL (máy này)
Đã kiểm tra: WSL2 distro `Ubuntu` có sẵn nhưng **chưa cài Node** (`command -v node` rỗng; `npm` chỉ là shim Windows qua `/mnt/c`). Mount `K:\` cũng báo lỗi nhưng không ảnh hưởng. Để chạy:
```bash
# trong WSL Ubuntu — cài Node 24 bằng nvm hoặc NodeSource, KHÔNG dùng node của Windows
git clone <repo> ~/dwp && cd ~/dwp      # clone vào ext4 của WSL, KHÔNG chạy trên /mnt/c (chậm, sai quyền 0600, symlink)
npm ci
npx vitest run --project unit packages/host packages/storage
npx vitest run                             # toàn bộ
```
Lưu ý: `npm ci` phải chạy TRONG WSL (native optional deps `@lydell/node-pty-linux-x64`, `@esbuild/linux-x64`… đã có trong `package-lock.json`). Không dùng chung `node_modules` với Windows.

### 2.3 Docker (thay thế)
`docker run --rm -v "$PWD":/src -w /src node:24 bash -lc "npm ci && npx vitest run --project unit"` (copy mã vào volume không phải bind-mount Windows nếu cần hiệu năng/quyền file).

### 2.4 Việc cần nhìn kỹ ở lần chạy Linux đầu tiên
`storage` ghi `secret.key` quyền 0600 · `linux/signaller` (SIGTERM tới group, SIGKILL) · `linux/proc` đọc `/proc/<pid>/stat` & `net/tcp` · PTY với `sh`/`bash` · server shutdown · `launcher` (với `pathValidator` Linux mới thêm, xem §4) · test dùng `symlinkSync` không cần quyền đặc biệt.

## 3. CI — `.github/workflows/ci.yml`

**Trạng thái kiểm chứng: CHƯA CHẠY THẬT (máy này không chạy được GitHub Actions).** Đã làm: parse YAML bằng PyYAML (cấu trúc 2 job, đủ step); trích script e2e nhiều dòng và kiểm `bash -n`; kiểm `node --import tsx` và cờ `vitest --reporter=junit --outputFile.junit=…` chạy được cục bộ. Chưa kiểm: `actions/*@v4`, cache npm, `google-chrome` trên runner, các cổng 7801–7804/5181–5184 trống, toàn bộ e2e trên Linux.

| Job | Chạy trên | Nội dung |
|---|---|---|
| `verify` | `ubuntu-latest`, `windows-latest` (`fail-fast:false`) | Node 24 + cache npm → `npm ci` → kiểm cwd (ổ đĩa HOA) → `npm run typecheck` → `npx eslint .` → `npx vitest run` (reporter default + junit) → upload artifact `reports/` (luôn chạy). |
| `e2e` | `ubuntu-latest` | `npm ci`, kiểm `google-chrome --version`, git identity cho fixture; chạy từng spec dùng API thật (`projects/actions/environments/settings`) với **server riêng + thư mục dữ liệu riêng** theo `docs/11-wave2b-brief.md` §5 (server `node --import tsx apps/server/src/main.ts`, chờ `/api/v1/system/health`, Playwright tự bật vite); sau đó `flows/tokens/shots` (không cần server). Upload log server + `apps/web/e2e/.results` + screenshot. |

Ghi chú vận hành:
- **Ổ đĩa HOA chỉ là vấn đề chạy local trên Windows**: vitest nạp 2 bản module khi cwd là `c:\…` (chữ thường) và mọi test fail. Runner GitHub luôn cho `D:\a\…` (HOA); bước "Kiểm tra cwd chuẩn" chỉ chốt giả định đó. Local luôn `cd "C:/Users/…/project-manager"` (xem STATUS).
- `_probe.spec.ts` (chẩn đoán) cố ý không đưa vào CI.
- Rủi ro cần canh ở lần chạy đầu: (1) `shots.spec.ts` chạy `mode: 'parallel'` và sinh nhiều ảnh → có thể chậm; (2) e2e `flows/tokens/shots` được viết cho prototype/mock, có thể lệch với shell hiện tại — nếu đỏ thì tách job hoặc cập nhật spec; (3) test PTY phụ thuộc tốc độ máy (SLOW timeout 180 s); (4) `windows-latest` có thể tạo `%TEMP%` dạng 8.3 (`RUNNER~1`) — host dùng `realpath.native` nên đã chịu được, vẫn là điểm cần nhìn; (5) lockfile sinh trên Windows nhưng đã chứa optional deps của linux-x64 (đã grep), `npm ci` nên ổn.
- E2E Windows không có trong CI (chỉ ubuntu) để giới hạn thời gian; Windows được phủ bởi `verify`.

## 4. API host mới (tham chiếu nhanh)

### 4.1 Allow once
```ts
const grant = await host.files.allowOnce(absPath, { ttlMs?: 30000 /* ≤ 300000 */ }); // { token, realPath, expiresAtMs }
await host.files.assertAllowed(absPath, { onceToken: grant.token }); // tiêu thụ token
await host.launcher.openWithCommand(id, absPath, { line, column, allowOnceToken: grant.token });
host.files.revokeOnce(grant.token); // dọn nếu thao tác lỗi trước khi tiêu thụ
```
Thuộc tính an toàn (đều có test trong `fs-guard-once.test.ts`, `launcher-custom.test.ts`, `external-editors-api.test.ts`): không đổi `getRoots()`; chỉ đúng realpath đã cấp (không path con/cha/anh em); token bị xóa ngay lần dùng đầu dù đúng hay sai (không dò path bằng cách lặp); có `onceToken` thì chỉ xét grant, không rơi về allowlist; phân giải lại tại lúc dùng nên tráo symlink/junction sau khi cấp quyền bị chặn; hết hạn theo TTL; tối đa 64 grant chờ dùng. Token là bí mật cục bộ trong tiến trình — không trả ra API/WS.

`pathValidator` của launcher giờ nhận `(path, { onceToken })`. **Linux trước đây không đặt `pathValidator`** (launcher chấp nhận mọi path tuyệt đối); đã thêm cùng validator như Windows để hành vi nhất quán — lưu ý khi chạy Linux lần đầu.

### 4.2 Lệnh editor tùy chỉnh (`launcher`)
`registerCommand({ id, name, executable, args?, argsAtLine? })` (runtime, không lưu bền) · `unregisterCommand(id)` · `openWithSpec({ executable, args?, argsAtLine? }, path, loc?)` (một lần, không đăng ký). Quy tắc: không shell (executable + args[] đi thẳng vào `spawn`); `args`/`argsAtLine` phải là mảng chuỗi (≤32 phần tử, ≤2048 ký tự, không NUL) có `{path}`, chỉ nhận placeholder `{path} {line} {column}`; executable phải tồn tại (tên → resolve qua PATH, ghim thành đường dẫn tuyệt đối để PATH đổi sau không chuyển hướng); từ chối shell/interpreter (`cmd powershell pwsh sh bash zsh fish dash ksh csh tcsh wscript cscript mshta wsl`); từ chối `candidatePaths`; không ghi đè lệnh có sẵn (`CONFLICT`); id `[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`. Path mở vẫn qua FileSystemGuard. Shim `.cmd/.bat` vẫn đi qua `planWin32` (từ chối `" % \r \n` trong tham số).

### 4.3 ProcessIdentity helper (`packages/host/src/common/process-identity.ts`)
`serializeProcessIdentity(id)` → `{ pid, startTimeMs, cmdlineHash }` thuần JSON · `parseProcessIdentity(unknown)` → `ProcessIdentity | null` (pid nguyên dương; `startTimeMs` hữu hạn ≥0 hoặc null; `cmdlineHash` là SHA-1 hex hoặc null; không cả hai null) · `toIdentityToken(id)` → dùng cho `adopt({expected})`, `isAlive(pid, expected)`, `terminate({expected})`. `identify` / `isAlive` / `matchesIdentity` không đổi. Không có helper đọc/ghi file registry — WP-A tự quyết (ghi atomically: temp + rename).

### 4.4 Editor tùy chỉnh ở server — giới hạn
`ExternalEditorService.registerCustom({ name, executable, args?, argsAtLine? })` đăng ký `custom:<slug>-<6 hex>` vào launcher rồi tạo bản ghi `{ name, command }`; xóa bản ghi thì gỡ lệnh; trùng tên → `CONFLICT` và gỡ lệnh vừa đăng ký. **Còn thiếu (ngoài vùng sở hữu WP-E):** (a) lưu bền định nghĩa (executable + args) — bản ghi chỉ giữ `command`, nên sau restart editor custom hiện `available:false` cho tới khi nạp lại định nghĩa; (b) route + contract. Đề xuất: thêm vào `@dwp/contracts` `CreateExternalEditorInput.custom?: { executable: string; args: string[]; argsAtLine?: string[] }`, cột JSON `custom` trong `external_editors` (migration mới), và khi khởi động server gọi `host.launcher.registerCommand` cho mọi bản ghi có `custom`.

## 5. Sửa test có sẵn
`packages/host/test/pty.test.ts` › "scrollback phía server…" thất bại cả trước thay đổi của WP-E: điều kiện chờ `text().split('SB_ONE').length >= 3` thỏa sớm nhờ tiêu đề cửa sổ cmd (`ESC]0;… - echo  SB_ONE BEL`) trước khi output thật đến, nên `readSince` trả lẫn `SB_ONE`. Đổi sang chờ dòng output thật `/(?<!echo\s+)SB_ONE\r?\n/` (tương tự SB_TWO); không đổi nội dung kiểm tra.

## 6. Ma trận tính năng × nền tảng

Chú giải: ✔ = đã chạy test thật trên nền tảng đó · ◐ = chỉ test thuần (logic/parsers/mock) chạy được, chưa chạy với OS thật · ✘ = chưa kiểm chứng · — = không hỗ trợ/không áp dụng. "Windows" = máy dev Windows 10; "Linux" = chưa có lần chạy nào (CI ubuntu + WSL có Node là nguồn kiểm chứng); macOS = chỉ stub.

| Tính năng | Windows | Linux | macOS |
|---|---|---|---|
| Runner spawn / tee redirect / pipe / backpressure / adopt | ✔ | ✘ (code `planPosix`) | — stub |
| Kill cả cây (3 tầng), guard PID/identity | ✔ | ✘ | — |
| Graceful kill | ◐ chỉ khi cây có cửa sổ/console riêng (§1); còn lại force | ✘ SIGTERM→SIGKILL, test `skipIf(!isLinux)` | — |
| Inspector (list/tree/identify/measure) | ✔ (PowerShell, chậm lần đầu) | ✘ (`/proc`; parsers ◐ có test thuần) | — |
| PortInspector | ✔ | ✘ (`/proc/net/tcp`; parser ◐) | — |
| PTY (node-pty/ConPTY), scrollback, cwd OSC | ✔ | ✘ | — |
| ShellDetector | ✔ | ✘ (◐ parser) | — |
| FileSystemGuard (traversal/symlink/ADS/device/UNC/backup) | ✔ | ✘ (nhánh POSIX chạy qua test chung nhưng chưa chạy trên Linux) | ◐ (guard thuần JS, dùng được) |
| FileSystemGuard "allow once" | ✔ | ✘ | ◐ |
| Launcher (editor/folder/url, lệnh giả, shim `.cmd`) | ✔ | ✘ (+`pathValidator` mới) | — |
| Launcher lệnh tùy chỉnh (`registerCommand`/`openWithSpec`) | ✔ | ✘ | — |
| ProcessIdentity helper | ✔ (có xác minh với process thật) | ◐ (phần thuần JSON) | ◐ |
| Server external-editors (confirm → allowOnce, custom) | ✔ | ✘ | — |
| Storage `secret.key` quyền 0600 | n/a (ACL) | ✘ | ✘ |
| Server shutdown tín hiệu (SIGTERM/SIGINT) | ◐ | ✘ | ✘ |
| CI workflow | — | ✘ chưa chạy thật | — |
| WebGL xterm, IME/paste lớn, screen reader thật | ✘ | ✘ | ✘ |

## 7. Mở / đề xuất
1. Đẩy repo lên GitHub để chạy CI lần đầu; sửa theo kết quả (đặc biệt e2e `flows/tokens/shots` và lần chạy ubuntu đầu tiên).
2. Cài Node trong WSL (hoặc dùng CI) để đóng R12 cho `packages/host`.
3. WP-A: dùng `parseProcessIdentity`/`serializeProcessIdentity` cho `runtime/processes.json`; cân nhắc §1.5 khi quyết định detached per-action.
4. Cần chủ contracts + storage cho phần lưu bền editor tùy chỉnh (§4.4).
5. `apps/server/test/ports-helpers.ts` (WP-C) có launcher giả thiếu 3 method mới (`registerCommand`, `unregisterCommand`, `openWithSpec`) → `tsc` của server báo lỗi TS2739; sửa bằng `launcher: { ...real.launcher, openUrl: …, … }` hoặc thêm 3 stub. Runtime vitest không bị ảnh hưởng.
