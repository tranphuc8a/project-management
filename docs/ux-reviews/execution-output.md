# UX gate — FB-C Output dạng Terminal cho Execution, Pha 1 (2026-12-05)

Phạm vi: `OutputViewer` dùng chung ở Project detail, `/executions/:id` và tab Output của Bảng dưới (compact). Không đổi server/contract. Thiết kế: `docs/design/14-project-terminal-output.md`.

## Bằng chứng
- e2e mock `e2e/execution-output.spec.ts` (13 test): chunk→dòng không lộ escape/`\r`; lọc mức/chữ/regex/đảo, lỗi mẫu (không hợp lệ, lồng nhau) được giải thích và không lọc gì; bộ lọc kênh cũ vẫn chạy; tìm (Ctrl+Shift+S, Enter/Shift+Enter, phân biệt hoa/thường, Esc); Xóa màn hình chỉ phía client + sống qua reload + "Hiện lại" + output mới sau khi xóa vẫn hiện; copy phần đã lọc/toàn bộ; wrap nhớ lựa chọn; tải phần lọc + link log gốc; không tràn ngang và axe 0 serious/critical ở 4 cỡ (1280/1024/768/390).
- e2e mock `e2e/execution-terminal.spec.ts` (8 test, xterm thật): chuyển Text|Terminal giữ dữ liệu và nhớ lựa chọn; lọc/tìm/xóa trên terminal; menu Sao chép có "Vùng chọn"; axe + không tràn ngang ở 4 cỡ; nút "Mở" không bao giờ tự mở, mở localhost bằng `noopener,noreferrer`, host ngoài localhost bắt buộc xác nhận (Hủy → không mở), `javascript:`/`user:pass@` không thành link, execution đã kết thúc chỉ còn Sao chép.
- Test bố cục cũ vẫn xanh: `bottom-panel.spec` "Output is one row" (một hàng ở Bảng dưới).
- Vitest: `output-lines` (có ca 50.000 dòng), `output-filter`, `output-search`, `output-prefs`, `output-links` (≥25 dòng log thực + ca độc hại), `terminal-links`, `terminal-writer`, `output-viewer` (xterm giả).

## Số đo (50.000 dòng, tsx/Node; trình duyệt chưa đo riêng)
Dựng mô hình dòng ≈370 ms (một lần), mỗi lô 200 dòng ≈2,2 ms, lọc chữ ≈28 ms, lọc regex ≈18 ms, tìm trên 2.000 dòng đang vẽ ≈4 ms, quét URL <500 ms. Text view vẽ tối đa 2.000 dòng; Terminal giữ scrollback theo cài đặt Terminals và chỉ dựng ≤5.000 dòng khi đang lọc.

## A11y
- Chuyển chế độ là radio-group có nhãn "Chế độ hiển thị output"; **Text là đường truy cập chính** (`role="log"`, `aria-live="off"`); Terminal là `role="group"` có nhãn + mô tả ẩn (chỉ đọc, Tab rời khung, Ctrl+Shift+C), xterm không đọc từng dòng.
- Tab/Shift+Tab/Esc trả về trang; Ctrl+Shift+S/F/Enter/M nổi lên viewer/shell; mức lỗi và kênh có chữ (không chỉ màu); kết quả tìm có nền + gạch chân; thông báo copy/xóa/"có thể mở …" qua live region `role="status"`.
- Link tới host ngoài localhost là `role="link"` không có `href`, mở bằng Enter/click qua hộp xác nhận.

## Rủi ro / việc thủ công
Trình đọc màn hình thật với Terminal; Tab/Esc thoát khung xterm trên Chrome/Edge/Firefox/Windows; quyền clipboard thật; mở host ngoài localhost và Swagger thật theo framework; màn cảm ứng 390px; hiệu năng Terminal 50.000 dòng trong trình duyệt thật (xterm không vẽ khi ngoài màn hình nên bù lại khi cuộn tới).
