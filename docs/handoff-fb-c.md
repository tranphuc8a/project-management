# Bàn giao FB-C (Output dạng Terminal cho Execution) — Pha 1

Nhánh `feat/portal-feedback-r3`, **chưa push**. Thiết kế: `docs/design/14-project-terminal-output.md` (mục 8 ghi các điểm lệch). Pha 2 (PTY/stdin/contract/migration = FB-C5..C7) **chưa làm**, chờ người dùng duyệt.

## Đã có (Pha 1, không đổi server/contract, không thêm thư viện)
- Text view dựa trên mô hình dòng (`output-lines.ts`: chunk→dòng, bỏ ANSI, `\r` tiến độ, mức log, dòng thụt kế thừa mức) + lọc kênh/mức/chữ/regex (`output-filter.ts`, chống ReDoS), tìm (`output-search.ts`), copy (đang hiển thị / toàn bộ / vùng chọn), Xóa màn hình phía client (`sessionStorage`, "Hiện lại"), wrap, tải phần lọc/toàn bộ/log gốc.
- Terminal view chỉ đọc (`ExecutionTerminal.tsx`, xterm lazy, `terminal-writer.ts` quyết định ghi gì): chuyển Text|Terminal, nhớ lựa chọn (`dwp.exec.output.v1`), tìm bằng SearchAddon, lọc = dựng lại từ các dòng khớp, nút "↓ N dòng mới".
- Nút "Mở" (`OpenAppMenu.tsx`, `useExecutionEndpoints.ts`, `output-links.ts`): URL/cổng từ output + `GET /ports` khớp `owner.executionId`; `parseSafeUrl` là cổng duy nhất; không bao giờ tự mở; host ngoài localhost phải xác nhận; execution đã kết thúc chỉ còn chữ + Sao chép.
- Tích hợp ở 3 nơi dùng chung `OutputViewer`: Project detail (truyền `framework` + cổng cấu hình của action), `/executions/:id`, tab Output của Bảng dưới (compact). Nhóm phím "Output" trong bảng `?`.

## Kiểm thử
- Vitest `apps/web/test/executions/*` (lines, filter, search, prefs, links, terminal-links, terminal-writer, output-viewer với xterm giả).
- E2E mock: `e2e/execution-output.spec.ts` (Text) và `e2e/execution-terminal.spec.ts` (Terminal + menu Mở, xterm thật).

## Lưu ý khi sửa tiếp
- xterm **không vẽ khi ngoài màn hình**: e2e phải `scrollIntoViewIfNeeded` khung trước khi đọc `.xterm-rows`.
- Link trong Text tới host ngoài localhost cố ý **không có `href`** (chặn "mở tab mới" né xác nhận).
- Máy tải cao: lần đầu Vite biên dịch chậm, đặt `test.setTimeout(90_000)` cho spec mới; chạy Playwright theo nhóm với `PLAYWRIGHT_CHANNEL=chrome`, port riêng, workers 1.

## Còn mở / kiểm thủ công
- Trình đọc màn hình ở chế độ Terminal (hiện hướng người dùng sang Text); Tab/Esc thoát khung xterm trên Chrome/Edge/Firefox/Windows; quyền clipboard thật; mở host ngoài localhost; mở Swagger thật theo framework; hành vi ở màn cảm ứng 390px.
- `ExecutionDetailScreen` và Bảng dưới chưa có `framework`/cổng cấu hình (cần truy vấn project/action) nên chưa gợi ý Swagger theo framework ở đó.
- Pha 2: chạy action trong PTY, WS `execution_input`/`execution_resize`, UI "Chạy trong Terminal".
