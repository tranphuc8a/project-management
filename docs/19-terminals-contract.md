# Hợp đồng Terminals (US3)

Kiểu dữ liệu: `packages/contracts/src/terminals.ts` (DTO, schema, mã lỗi, tên sự kiện) và `realtime.ts` (message client → server). Mọi đường dẫn REST có tiền tố `/api/v1`. Response thành công bọc `{ data }`; lỗi theo `ApiErrorResponse` (`{error:{code,message,details?,requestId}}`). Mã miền chi tiết nằm ở **`error.details.errorCode`** (`TerminalErrorCode`), cùng quy ước `docs/16`/`docs/17`: UI quyết định hành vi theo `details.errorCode`, hiển thị `message`.

## Nguyên tắc chung

- **PTY thật** (`@lydell/node-pty`): Linux forkpty, Windows ConPTY. Phiên chỉ sống trong bộ nhớ của backend; bản ghi DB chỉ là metadata. Backend khởi động lại → phiên đang `running` được đánh dấu **`lost`** (`recoverable:false`, `lostReason:'backend_restarted'`); PTY không bao giờ được "nhận lại" và UI phải nói rõ "không khôi phục được", không tự kết nối lại.
- **Không thay thế shell âm thầm.** Shell/profile chọn mà không chạy được → lỗi `TERMINAL_SHELL_UNAVAILABLE` kèm `reason`; không chuyển sang shell khác.
- **cwd luôn nằm trong project.** `cwd` (hoặc `cwdDefault` của profile) phải thuộc thư mục project sau khi `realpath` (symlink thoát ra ngoài bị chặn, `..` bị chặn). Mặc định = `cwdDefault` của profile, sau đó thư mục project.
- **Secret không vào profile.** Biến môi trường của profile có tên giống credential (`TOKEN`, `PASSWORD`, `SECRET`, `KEY`, …) bị từ chối 422 (profile được xuất/sao lưu cùng cấu hình). Shell kế thừa môi trường allowlist của host, **không** kế thừa secret của backend.
- **Nội dung terminal không bao giờ vào log của backend** (chỉ id, kích thước, mã lỗi).
- **Xác thực**: mọi REST và cả bước nâng cấp WebSocket `/ws` cần cookie `dwp_session` + `Host`/`Origin` loopback hợp lệ (cùng `plugins/security.ts`). Không có cookie → HTTP 401 ngay ở bước upgrade, không có kết nối WS.
- Giới hạn đồng thời: tối đa **16** phiên `running` (`DWP_MAX_TERMINAL_SESSIONS`, 1–64). Phiên đã thoát giữ scrollback trong bộ nhớ (16 phiên gần nhất); phiên đã đóng giữ 50 dòng lịch sử.
- Scrollback mỗi phiên: ≤ 1 MiB và ≤ 10 000 dòng (cũ nhất bị bỏ trước → `truncated`).

## REST

Đường cố định (`/terminals/shells`) được đăng ký trước `/terminals/:id`.

### Shell và profile

| Method | Path                             | Body / query                                                                                                          | → `data`                                                                                                                                                                                                           |
| ------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/terminals/shells`              | —                                                                                                                     | `ShellDetectResultDto` `{platform, shells:[{name, executable, available, reason, source, args}]}`; shell không chạy được vẫn có trong danh sách với `reason`                                                       |
| GET    | `/terminal-profiles`             | —                                                                                                                     | `{profiles: TerminalProfileDto[]}` (theo tên). `available`/`unavailableReason` kiểm tra **lúc gọi**. Lần đầu (chưa có profile) tự tạo profile mặc định từ shell khả dụng đầu tiên; không có shell → danh sách rỗng |
| POST   | `/terminal-profiles`             | `CreateTerminalProfileSchema` `{name, executable, args?, env?, cwdDefault?, startupCommand?, projectId?, isDefault?}` | 201 `TerminalProfileDto`. `isDefault:true` bỏ cờ mặc định của profile khác                                                                                                                                         |
| PATCH  | `/terminal-profiles/:id`         | `UpdateTerminalProfileSchema` (≥ 1 trường; không đổi `isDefault` ở đây)                                               | `TerminalProfileDto`                                                                                                                                                                                               |
| DELETE | `/terminal-profiles/:id`         | —                                                                                                                     | 204. Phiên đã mở từ profile này vẫn chạy/được giữ (`profileId` thành `null`)                                                                                                                                       |
| POST   | `/terminal-profiles/:id/default` | body rỗng                                                                                                             | `TerminalProfileDto` (chỉ một profile mặc định)                                                                                                                                                                    |

`startupCommand` (một dòng) được gõ vào shell ngay sau khi khởi động, kèm Enter. `args` là mảng đối số, **không** phải dòng lệnh shell.

### Phiên

| Method | Path                      | Body / query                                                                   | → `data`                                                                                                                                                                                                                                                |
| ------ | ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/terminals`              | `?includeClosed=true\|false\|1\|0&projectId`                                   | `{sessions: TerminalSessionDto[]}`: `running`, `exited`, `lost`; `closed` chỉ khi `includeClosed`                                                                                                                                                       |
| POST   | `/terminals`              | `OpenTerminalSchema` `{projectId, cols, rows, profileId?, name?, cwd?}`        | **201** `TerminalSessionDto` (`state:'running'`). Không có `profileId` → profile mặc định (tự tạo nếu chưa có profile nào) → profile khả dụng đầu tiên. Tên mặc định = tên profile, trùng thì thêm ` 2`, ` 3`…                                          |
| GET    | `/terminals/:id`          | —                                                                              | `TerminalSessionDto`                                                                                                                                                                                                                                    |
| PATCH  | `/terminals/:id`          | `RenameTerminalSchema` `{name}` (1–100 ký tự)                                  | `TerminalSessionDto`. Phát `terminal.state` cho mọi socket đang theo dõi                                                                                                                                                                                |
| DELETE | `/terminals/:id`          | —                                                                              | 200 `TerminalSessionDto`. Phiên `running`: **dừng cả cây tiến trình** rồi trả `state:'closed'` (giữ làm lịch sử). Phiên `exited`/`lost`/`closed`: **dismiss** — bản ghi bị xóa, trả trạng thái trước khi xóa; GET sau đó → 404                          |
| POST   | `/terminals/:id/resize`   | `ResizeTerminalSchema` `{cols 1–1000, rows 1–500}`                             | `TerminalSessionDto` (`cols`/`rows` mới). Phiên không chạy → 409 `TERMINAL_NOT_RUNNING`. Dùng khi không có WS; có WS thì gửi `terminal_resize`                                                                                                          |
| GET    | `/terminals/:id/snapshot` | `?afterSeq` (số nguyên ≥ 0; bỏ trống = toàn bộ scrollback còn giữ)             | `TerminalAttachDto` `{session, snapshot:{data, lastSeq, truncated, reset, droppedBytes}}`. Chỉ đọc, không đăng ký nhận sự kiện. Dùng cho client không có WS / chẩn đoán; client WS dùng `subscribe`/`resume`                                            |
| GET    | `/terminals/:id/log`      | `?raw=true\|false\|1\|0` (mặc định bỏ escape sequence ANSI/OSC, `\r\n` → `\n`) | **Không** bọc `{data}`: `text/plain; charset=utf-8`, `Content-Disposition: attachment; filename="terminal-<id>.log"`, `Cache-Control: no-store`, header `x-terminal-truncated`. Phiên `lost`/đã bị loại khỏi bộ nhớ → 409 `TERMINAL_OUTPUT_UNAVAILABLE` |

Ý nghĩa `TerminalSessionDto.state`: `running` (backend này đang giữ PTY), `exited` (shell tự thoát; còn scrollback để xem, `exitCode`/`exitSignal`), `closed` (người dùng đóng), `lost` (backend cũ đã mất). `lastSeq` = seq output mới nhất (0 nếu chưa in gì hoặc đã `lost`). `cols`/`rows` chỉ có khi `running`.

Body giới hạn: phiên 16 KiB, profile 2 MiB (quá → 413 `VALIDATION_FAILED`, `errorCode:'PAYLOAD_TOO_LARGE'`).

### Ánh xạ lỗi REST

| Tình huống                                                      | HTTP | `error.code`        | `details`                                                                                                                                     |
| --------------------------------------------------------------- | ---- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Body/query/params sai schema                                    | 400  | `VALIDATION_FAILED` | `{issues}` (chuẩn của `parseRequest`)                                                                                                         |
| Phiên không tồn tại (kể cả đã dismiss)                          | 404  | `NOT_FOUND`         | `{errorCode:'TERMINAL_NOT_FOUND', sessionId}`                                                                                                 |
| Profile không tồn tại                                           | 404  | `NOT_FOUND`         | `{errorCode:'TERMINAL_PROFILE_NOT_FOUND', profileId}`                                                                                         |
| `projectId` (của phiên hoặc profile) không tồn tại              | 404  | `NOT_FOUND`         | `{errorCode:'TERMINAL_PROJECT_NOT_FOUND', projectId}`                                                                                         |
| Trùng tên profile (không phân biệt hoa thường)                  | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_PROFILE_NAME_CONFLICT'}`                                                                                                |
| Trường profile không hợp lệ (tên/đường dẫn/env quá giới hạn…)   | 422  | `VALIDATION_FAILED` | `{errorCode:'TERMINAL_PROFILE_INVALID'}`                                                                                                      |
| Env của profile có tên giống secret                             | 422  | `VALIDATION_FAILED` | `{errorCode:'TERMINAL_PROFILE_SECRET_ENV', names:[...]}` (chỉ tên, không giá trị)                                                             |
| `cwd` ngoài project (kể cả qua symlink / `..`)                  | 403  | `PATH_NOT_ALLOWED`  | `{errorCode:'TERMINAL_CWD_NOT_ALLOWED', projectId}`                                                                                           |
| `cwd` không tồn tại / không phải thư mục                        | 403  | `PATH_NOT_ALLOWED`  | `{errorCode:'TERMINAL_CWD_INVALID'}`                                                                                                          |
| Shell/profile không chạy được                                   | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_SHELL_UNAVAILABLE', executable, reason:'executable_not_found'\|'not_a_file'\|'not_executable'}` — không thay shell khác |
| Không chọn profile và máy không có shell khả dụng               | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_NO_SHELL'}`                                                                                                             |
| Spawn thất bại dù shell tồn tại (quyền, giới hạn hệ điều hành…) | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_SPAWN_FAILED', executable}`                                                                                             |
| Quá số phiên chạy đồng thời                                     | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_LIMIT_REACHED', limit}` — đóng một phiên rồi thử lại                                                                    |
| Resize khi phiên không `running`                                | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_NOT_RUNNING', sessionId, state}`                                                                                        |
| Tải log của phiên không còn output                              | 409  | `CONFLICT`          | `{errorCode:'TERMINAL_OUTPUT_UNAVAILABLE', state}`                                                                                            |
| Thư viện PTY không nạp được                                     | 503  | `INTERNAL_ERROR`    | `{errorCode:'TERMINAL_PTY_UNAVAILABLE'}`                                                                                                      |
| Nền tảng không hỗ trợ terminal                                  | 501  | `INTERNAL_ERROR`    | `{errorCode:'TERMINAL_UNSUPPORTED_PLATFORM'}`                                                                                                 |
| Backend đang tắt                                                | 503  | `INTERNAL_ERROR`    | `{errorCode:'SHUTTING_DOWN'}`                                                                                                                 |

## WebSocket `/ws` — topic `terminal:<id>`

Dùng chung endpoint, envelope và cơ chế `subscribe`/`resume` với các topic khác, nhưng **topic terminal không dùng ring buffer của hub** (output tốc độ cao; scrollback của phiên đã là lịch sử có giới hạn và đánh số). Vì vậy:

- **`seq` của terminal là seq của phiên** (`TerminalSession.lastSeq`: mỗi chunk output = +1, chunk đầu = 1), **không** phải seq của hub. Con trỏ của client là `data.seq` của `terminal.output` (hoặc `snapshot.lastSeq`).
- Topic terminal **không bao giờ** nhận `resync_required`; lệch/mất được báo bằng cờ `reset`/`truncated` trong `terminal.snapshot`.
- Có thêm topic list `terminals` (đi qua hub bình thường, có replay): sự kiện `terminals.changed {id, projectId, state}` mỗi khi một phiên đổi trạng thái/tên/kích thước — để màn hình danh sách refetch `GET /terminals`.

### Client → server

| Message                                              | Điều kiện                                                                                    | Hiệu lực                                                                                                                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{type:'subscribe', topic:'terminal:<id>'}`          | phiên tồn tại (kể cả `exited`/`lost`)                                                        | Server gửi `terminal.snapshot` với **toàn bộ** scrollback còn giữ, rồi các sự kiện trực tiếp. Gọi lại trên topic đã subscribe = gắn lại từ đầu (luôn có snapshot mới) |
| `{type:'resume', topic:'terminal:<id>', afterSeq:N}` | như trên                                                                                     | Như `subscribe` nhưng snapshot chỉ chứa output **sau** seq `N`. Dùng khi kết nối lại                                                                                  |
| `{type:'unsubscribe', topic:'terminal:<id>'}`        | —                                                                                            | Ngừng nhận (không đóng phiên)                                                                                                                                         |
| `{type:'terminal_input', topic, data}`               | đã `subscribe`/`resume` topic đó trên **socket này**; phiên `running`; `data` 1–65 536 ký tự | Ghi nguyên văn vào PTY (phím điều khiển giữ nguyên: Ctrl+C = `"\u0003"`, Ctrl+D = `"\u0004"`)                                                                         |
| `{type:'terminal_resize', topic, cols, rows}`        | như trên; `cols` 1–1000, `rows` 1–500                                                        | Đổi kích thước PTY; mọi socket đang theo dõi nhận `terminal.state` với `cols`/`rows` mới                                                                              |
| `{type:'ping'}`                                      | —                                                                                            | `{type:'pong'}`                                                                                                                                                       |

`topic` của `terminal_input`/`terminal_resize` phải khớp `^terminal:[A-Za-z0-9._-]{1,200}$`. Nhiều tab/socket có thể cùng theo dõi một phiên: input của các socket được trộn theo thứ tự đến, kích thước theo lần resize cuối.

### Server → client

Envelope chuẩn `{v:1, seq, ts, topic, type, data}`:

| `type`              | `data`                                                                                    | Ghi chú                                                                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terminal.snapshot` | `{session: TerminalSessionDto, snapshot:{data, lastSeq, truncated, reset, droppedBytes}}` | Luôn là frame đầu tiên sau `subscribe`/`resume`. Envelope `seq` = `max(1, lastSeq)` (không dùng làm con trỏ)                                                                                                                            |
| `terminal.output`   | `{sessionId, seq, data}`                                                                  | `seq` = seq của phiên, tăng dần; envelope `seq` bằng `data.seq`. `data` là văn bản UTF-8 đã giải mã (không bao giờ cắt giữa ký tự) kèm escape sequence nguyên văn để ghi thẳng vào xterm.js. Gộp theo ~10 ms, chunk ≤ ~64 KiB           |
| `terminal.state`    | `{sessionId, session: TerminalSessionDto}`                                                | Đổi tên, resize, shell thoát/đóng. Envelope `seq` = seq output mới nhất (≥ 1), **không** dùng làm con trỏ                                                                                                                               |
| `terminal.exit`     | `{sessionId, exitCode, signal}`                                                           | Shell kết thúc (kể cả do `DELETE`). Theo sau bởi một `terminal.state` (`exited`/`closed`). Phiên đã `exited` vẫn xem được scrollback nhưng `terminal_input` → lỗi `SESSION_NOT_RUNNING`                                                 |
| lỗi                 | khung **không** phải envelope: `{type:'error', topic, code, message}`                     | `code` ∈ `TerminalSocketErrorCode`: `NOT_SUBSCRIBED`, `SESSION_NOT_FOUND`, `SESSION_NOT_RUNNING`, `RATE_LIMITED`, `INVALID_INPUT`, `INVALID_SIZE`, `TOO_MANY_TERMINALS`, `TERMINAL_ERROR`. Socket **giữ nguyên** (lỗi có thể khôi phục) |

Ý nghĩa cờ của `snapshot`:

- `reset:true` — client phải **xóa màn hình** rồi ghi `data` (kể cả khi rỗng). Xảy ra khi `afterSeq` vượt quá seq của phiên (phiên khác/đã làm lại) hoặc phiên không còn trong bộ nhớ (`lost`, hoặc `exited` đã bị loại): khi đó `data:''`, `lastSeq:0`, `session.state` cho biết lý do, và **sẽ không có sự kiện trực tiếp** — UI hiển thị trạng thái "mất/đã thoát", không kết nối lại.
- `truncated:true` — có output client chưa thấy đã bị scrollback loại bỏ (hoặc, với `resume`, khoảng trống giữa `afterSeq` và dữ liệu còn giữ): ghi `data` và hiển thị chú thích "một phần output cũ đã bị cắt" (`droppedBytes` = tổng byte đã bỏ từ đầu phiên). Dòng đầu bị cắt dở được bỏ để không chứa escape sequence cụt.

### Quy tắc client (không mất, không trùng dòng)

1. Giữ `lastSeq` cho mỗi phiên đang mở. Khi nhận `terminal.snapshot`: nếu `reset` → `term.reset()`; ghi `snapshot.data`; `lastSeq = snapshot.lastSeq`.
2. Khi nhận `terminal.output`: nếu `data.seq <= lastSeq` → **bỏ** (đã có); ngược lại ghi `data.data`, `lastSeq = data.seq`.
3. **Mở lần đầu / tải lại trang**: `subscribe` (nhận toàn bộ scrollback còn giữ). **Kết nối lại WS** (mất mạng, `1013`): với mỗi phiên đang hiển thị gửi `resume {afterSeq: lastSeq}` ngay sau khi nhận `server.hello`; không cần gọi REST. `bootId` trong `server.hello` đổi ⇒ backend đã restart ⇒ phiên cũ là `lost` (snapshot sẽ nói rõ).
4. Server bảo đảm snapshot và luồng trực tiếp liền mạch (lấy snapshot và đăng ký nhận cùng một bước đồng bộ): sau snapshot với `lastSeq = S`, output tiếp theo có `seq > S`, không thiếu không lặp; quy tắc 2 chỉ là lưới an toàn.
5. Gửi `terminal_resize` khi container đổi cỡ (đã debounce phía client) và ngay sau `snapshot` nếu cỡ hiển thị khác `session.cols/rows`.

### Giới hạn và đóng kết nối

- Một message WebSocket ≤ **512 KiB** (đủ cho 64 Ki ký tự input sau khi JSON escape); lớn hơn → server đóng **1009**.
- Message không phải JSON → đóng **1007**. Sai schema (input rỗng/quá 65 536 ký tự, `cols`/`rows` ngoài khoảng, `topic` terminal sai định dạng) hoặc topic không thuộc allow-list → đóng **1008** (lỗi lập trình của client, như các message khác).
- Chưa `subscribe` mà gửi `terminal_input`/`terminal_resize` → khung lỗi `NOT_SUBSCRIBED` (socket giữ nguyên, không ghi gì vào PTY). Phiên không tồn tại → `SESSION_NOT_FOUND`; phiên không `running` → `SESSION_NOT_RUNNING`.
- Rate limit theo socket cho `terminal_input`/`terminal_resize`: token bucket **400 message burst, 200 message/s**; riêng input **1 Mi ký tự burst, 1 Mi ký tự/s**. Vượt → message bị **bỏ** và nhận lỗi `RATE_LIMITED`; **50 lần bị bỏ liên tiếp** → đóng **1008**.
- Một socket theo dõi tối đa **32** terminal (`TOO_MANY_TERMINALS`).
- Client đọc quá chậm (bộ đệm gửi > 8 MiB) → server đóng **1013**; client kết nối lại và `resume` từ `lastSeq` của mình (không mất dữ liệu, scrollback là nguồn chuẩn).
- Backend tắt: `terminals.close()` dừng mọi shell (bản ghi vẫn `running` để lần chạy sau báo `lost`); WS đóng cùng server.

## Ghi chú vận hành

- **Đóng phiên dọn tiến trình**: `DELETE` (và tắt backend) dừng shell cùng mọi tiến trình nó đã chạy (kể cả job nền); không để tiến trình mồ côi.
- **Restart**: phiên `running` cũ → `lost` ngay khi backend lên (có `terminals.changed`), vẫn liệt kê để UI báo và cho phép dismiss.
- Cách đo/chẩn đoán: `GET /terminals/:id/snapshot` cho cùng dữ liệu như frame `terminal.snapshot`.

## Giao diện Terminals v2 (LR-6): bố cục và phím tắt

Không đổi API/WS ở trên; phần này ghi các quy ước phía UI mà người dùng và kiểm thử dựa vào.

- **Bố cục**: màn `/terminals` là trang `workbench` (không cuộn trang). Một thanh `TermBar` cao 36 px gộp tab phiên (chấm trạng thái, đổi tên bằng bấm đúp/`F2`, đóng ×), nút "Mở terminal mới", chia màn hình, Profile và "Hiển thị" (cài đặt). Lưới pane chiếm toàn bộ chiều cao còn lại; mỗi pane có chân trang 20 px (trạng thái kết nối · project · thư mục · cỡ `cột×hàng` · nút `?`). Host xterm không còn `clamp`/`min-height`: ở 1280×720 cao ≥ 560 px (không Bảng dưới), ≥ 360 px (Bảng dưới mở mặc định), ≥ 660 px (Focus).
- **Toolbar pane** là lớp phủ góc trên phải (hiện khi rê chuột hoặc có focus bàn phím; màn cảm ứng luôn hiện): `Tìm` và `⋯` (Sao chép, Dán, Tạm dừng/Tiếp tục, Cuộn xuống cuối, Rời terminal, Tải output ▸, Phím đặc biệt ▸). Cảnh báo kết nối (mất kết nối, tạm dừng, cắt output, shell đã thoát) là một dải phủ phía trên host nên không làm đổi cỡ terminal.
- **Refit**: xterm tự khớp lại bằng `ResizeObserver` (debounce 120 ms) khi host đổi cỡ hoặc hiện lại sau khi bị ẩn (Focus, tối đa hóa Bảng dưới). Host đo 0×0 (đang ẩn) **không** được khớp lại và **không** gửi `terminal_resize` — nếu không xterm sẽ co về 2×1 và PTY nhận cỡ vô nghĩa.
- **Phím tắt trong terminal** (`Ctrl+Shift+…`, vì `Tab`/`Esc`/`Ctrl+chữ` thuộc về shell): `C` sao chép vùng chọn · `V` dán · **`S` tìm trong output** (trước LR-6 là `F`) · `M` rời terminal (hoặc `Esc` hai lần) · `←`/`→` đổi pane · **`F` bật/tắt Focus** và `Enter` toàn màn hình (xterm không gửi hai chord này vào shell; sự kiện đi tiếp tới shell của trang). Lý do đổi tìm kiếm sang `S`: `Ctrl+Shift+F` là chord Focus của cả ứng dụng (docs/design/10 §B5) và trước đây bị xterm nuốt nên Focus không bật được khi con trỏ ở terminal.
