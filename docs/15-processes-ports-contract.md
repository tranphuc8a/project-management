# Hợp đồng Processes & Ports (US4, T041–T042)

Kiểu dữ liệu: `packages/contracts/src/processes.ts`, `ports.ts`. Response bọc `{ data }`; lỗi theo `ApiErrorResponse` với ánh xạ mã trong `PROCESS_ERROR_API_CODE` / `PORT_ERROR_API_CODE` (ACKNOWLEDGEMENT_REQUIRED→412 `CONFIRMATION_REQUIRED`, PROCESS_NOT_FOUND→404, IDENTITY_MISMATCH→409 `CONFLICT`, PROTECTED_PROCESS→403 `FORBIDDEN`, BINDING_CONFLICT→409, INVALID_PORT→400).

## Processes
| Method | Path | → |
|---|---|---|
| GET | `/processes?scope=portal\|all&query&limit` | `ProcessListDto` (`processes`, `truncated`) |
| GET | `/processes/:pid` | `ProcessDetailDto` (cây con, `requiresAcknowledgement`) |
| POST | `/processes/:pid/stop` body `StopProcessRequestSchema` `{acknowledged?, expectedStartTicks?}` | `StopProcessResultDto`. Process không do portal quản lý (managed=false) mà thiếu `acknowledged:true` → 412 `CONFIRMATION_REQUIRED`; pid được bảo vệ (backend, tổ tiên, pid ≤ 2) → 403. UI luôn gửi `expectedStartTicks` đã thấy để chống pid reuse (lệch → 409). |

## Ports
| Method | Path | → |
|---|---|---|
| GET | `/ports?query` | danh sách listener TCP + chủ cổng (`ownerUnknown` khi không đọc được) |
| GET | `/ports/:port` | `check`: `{port, available, owner, ownerUnknown, bindings}` |
| GET | `/ports/:port/suggest?count` | các cổng rảnh gần nhất |
| POST | `/ports/preflight` body `{actionId, port?}` | `{conflict, owner, suggestions, source, ...}` — KHÔNG tự dừng chủ cổng |
| GET/POST | `/ports/bindings` | danh sách / tạo binding port↔action/project |
| PATCH/DELETE | `/ports/bindings/:id` | sửa / xóa binding |
(`/ports/bindings` đăng ký trước `/ports/:port`.)

## Liên quan Action
`ProjectActionDto`/`CreateActionSchema`/`UpdateActionSchema` thêm `port: number|null` (cột `actions.port` đã có sẵn). Trước khi chạy action có port, UI gọi `POST /ports/preflight`; nếu `conflict` thì cảnh báo, nêu chủ cổng + gợi ý cổng thay thế, cho phép "Chạy vẫn" tường minh hoặc đổi cổng của action; không bao giờ tự dừng chủ cổng.

## Giới hạn
Linux (đọc /proc); Windows chưa có driver (`UnsupportedPlatformError`). Process managed = execution của backend này + cây con + orphan đã xác minh danh tính.
