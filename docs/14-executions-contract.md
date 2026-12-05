# Hợp đồng Executions (US2, T028–T029)

Kiểu dữ liệu: `packages/contracts/src/executions.ts` (đã có). Mọi response bọc `{ data }` (list có `nextCursor`), lỗi theo `ApiErrorResponse`. Thời gian là epoch ms (riêng `OutputEntryDto.at` là ISO).

## Action
| Method | Path | Body → Response |
|---|---|---|
| GET | `/projects/:projectId/actions` | → `ProjectActionDto[]` (nay có thêm `timeoutMs: number\|null`, `maxAttempts: number`) |
| POST | `/projects/:projectId/actions` | `CreateActionSchema` → 201 `ProjectActionDto`. `workingDirectory` mặc định = working dir của project, phải nằm trong thư mục project (403 `PATH_NOT_ALLOWED` nếu ra ngoài, kể cả symlink). `useShell` mặc định false. |
| PATCH | `/actions/:actionId` | `UpdateActionSchema` → `ProjectActionDto` |
| DELETE | `/actions/:actionId` | → 204 (lịch sử execution được giữ) |

## Execution
| Method | Path | Body/Query → Response |
|---|---|---|
| POST | `/actions/:actionId/run` | `RunActionRequestSchema` (body tùy chọn) → 202 `ExecutionDto` (state `queued`). Action đang queued/starting/running → 409 `CONFLICT`. Action không tồn tại → 404. |
| GET | `/executions` | `ExecutionListQuerySchema` → `{ data: ExecutionDto[], nextCursor }` (mới nhất trước) |
| GET | `/executions/queue` | → `{ data: ExecutionQueueDto }` |
| GET | `/executions/:id` | → `{ data: ExecutionDetailDto }` (có `attempts`, `environment` đã che secret). **Không còn trường `output`.** |
| GET | `/executions/:id/output` | `ExecutionOutputQuerySchema` (`afterSeq`, `stream`, `limit`) → `{ data: ExecutionOutputDto }` |
| GET | `/executions/:id/log` | tải log thô (`text/plain`, `Content-Disposition: attachment`) |
| POST | `/executions/:id/cancel` | → `{ data: ExecutionDetailDto }` (queued → cancelled; running → dừng cả cây tiến trình, chờ kết thúc) |
| POST | `/executions/:id/rerun` | → 202 `ExecutionDto` mới (`rerunOf` = id gốc). Execution chưa kết thúc → 409 `CONFLICT`. |

Thay thế hợp đồng US1: `POST /actions/:id/run` không còn trả output; `GET /executions/:id` không còn `output: string[]`.

## Trạng thái
`queued → starting → running → succeeded | failed | cancelled | timed_out`. Retry (action `maxAttempts > 1`) đưa execution về `queued` với `attempt` tăng; mọi attempt nằm trong `attempts`. Timeout → `timed_out`. Hủy không retry. Backend khởi động lại: execution dở dang → `failed`, `signal = 'INTERRUPTED'`.

## Realtime (WebSocket `/ws`, envelope có `seq` theo topic, hỗ trợ `resume`)
- Topic `execution:<id>`: `execution.state` (`ExecutionStateEventData`), `execution.output` (`ExecutionOutputEventData`, entries có `seq` tăng dần theo execution; gộp batch ≤ ~50ms).
- Topic `executions` (mới, cần thêm vào danh sách topic hợp lệ): `executions.changed` (`ExecutionsChangedEventData`) — client refetch list/queue.
- Output thiếu/gap: client gọi `GET /executions/:id/output?afterSeq=<lastSeq>` để bù.

## Giới hạn & an toàn
- Log lưu file riêng (`<dataDir>/logs/<executionId>*.log`), xoay vòng tối đa 5 × 1 MiB mỗi execution; `truncated: true` khi phần cần đọc đã bị xoay mất.
- Mặc định tối đa 4 execution chạy đồng thời; còn lại `queued`.
- Command là executable + args; shell chỉ khi action đặt `useShell: true`. Env của tiến trình con lấy từ allowlist, không kế thừa toàn bộ môi trường.
- Xóa project/action không xóa lịch sử execution.

## Ghi chú FB-C (Pha 1, không đổi contract)
Web dựng "dòng" từ các `OutputEntryDto` (chunk) ở phía client (`screens/executions/output-lines.ts`); `GET /executions/:id/output`, `execution.output` và `seq` không đổi. Nút "Mở" đối chiếu `GET /ports` theo `owner.executionId` (module ports, xem `15-processes-ports-contract.md`). Pha 2 (PTY) xem mục dưới.

## Chạy trong Terminal tương tác (`tty`, FB-C5/C6, Pha 2 — backend)
Thiết kế: `docs/design/14-project-terminal-output.md` §2.3. Chỉ thêm, tương thích ngược; mặc định mọi thứ chạy pipe như cũ.

- **Chạy:** `POST /actions/:id/run {tty: true}` (mặc định `false`). `ExecutionDto.tty: boolean` (server luôn gửi; thiếu = `false`). `POST /executions/:id/rerun` và các lần retry **giữ** `tty`. Cột `executions.tty` (migration `0013-execution-tty.sql`, rollback tay `rollback/0013-down.sql`); bản ghi cũ = `false`. Backup chỉ chứa bảng cấu hình nên không bị ảnh hưởng.
- **Khả dụng:** cờ `DWP_EXEC_TTY=on|off` (mặc định `on` trên Linux, `off` trên Windows vì ConPTY chưa kiểm chứng). `GET /health` `data.features` có `'executions.tty'` chỉ khi bật. Tắt mà vẫn gửi `tty:true`/rerun execution tty → **409** `details.errorCode = 'TTY_UNAVAILABLE'` (không tạo execution).
- **Hành vi:** chương trình có TTY thật (`TERM=xterm-256color`, `COLORTERM=truecolor`, mặc định 120×30 tới khi client `execution_resize`). stdout và stderr **gộp**, mọi chunk ghi vào log với `stream: 'stdout'` (`OutputStreamSchema` giữ nguyên) → LogStore, `execution.output`, `GET /output`, tải log không đổi. `useShell` ghép như Node `shell:true` (`/bin/sh -c`, Windows `cmd.exe /d /s /c`). Dừng: SIGTERM nhóm tiến trình → (ân hạn) → SIGKILL + kill cả cây; nút Dừng/timeout như pipe.
- **Không sống sau restart:** PTY chết theo backend và không được adopt; execution `tty` dở dang → `failed`, `signal = 'INTERRUPTED'` như execution pipe (bản thân execution pipe hiện cũng không được adopt trong slice này).
- **WS client → server** (topic `execution:<id>`, socket phải `subscribe` trước):
  - `execution_input {topic, data}` — `data` 1..65 536 ký tự (và ≤ 64 KiB UTF-8); Ctrl+C là `\x03`.
  - `execution_resize {topic, cols, rows}` — cùng giới hạn với `terminal_resize`.
  - Sai schema/quá cỡ → đóng socket `1008` (như terminal). Từ chối theo ngữ cảnh → frame `{type:'error', topic, code, message}`: `NOT_SUBSCRIBED`, `EXECUTION_NOT_FOUND`, `NOT_INTERACTIVE` (execution pipe), `NOT_RUNNING` (queued/starting/đã kết thúc), `RATE_LIMITED`, `INVALID_INPUT`, `INVALID_SIZE`, `EXECUTION_ERROR`.
  - Rate limit dùng chung với terminal (`apps/server/src/realtime/rate-limit.ts`: 400 msg burst / 200 msg/s, 1 MiB ký tự burst & /s; 50 lần bị từ chối liên tiếp → đóng `1008`). Mỗi tin đều bị tính, kể cả tin bị từ chối.
- **Bảo mật:** cùng cookie phiên + Origin/Host loopback như mọi WS; nội dung phím **không bao giờ** vào log backend (chỉ `executionId`, số byte, tên lỗi), không vào LogStore (chỉ output của PTY, gồm echo nếu chương trình có echo — prompt mật khẩu không echo thì không lưu), không lặp lại trong frame lỗi. Không có vai trò/quyền mới.
- **Chưa làm (WP sau):** UI (FB-C7), HTTP route nhập, kiểm tay Windows/ConPTY.
