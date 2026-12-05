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
Web dựng "dòng" từ các `OutputEntryDto` (chunk) ở phía client (`screens/executions/output-lines.ts`); `GET /executions/:id/output`, `execution.output` và `seq` không đổi. Nút "Mở" đối chiếu `GET /ports` theo `owner.executionId` (module ports, xem `15-processes-ports-contract.md`). Pha 2 (PTY: cờ `tty`, `execution_input`/`execution_resize`) chưa có trong contract — xem `docs/design/14-project-terminal-output.md` mục 2.3.
