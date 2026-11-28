# UX gate — US2 Executions & Actions (2026-11-28)

Phạm vi: `/executions` (hàng đợi + lịch sử), `/executions/:id` (chi tiết, attempts, OutputViewer hai kênh), cấu hình Actions trong chi tiết project, panel Thực thi ở project detail.

## Bằng chứng
- Ảnh: `docs/ux-reviews/assets/executions/{executions,execution-detail,action-form}-{dark,light}-{1280,1024,768,390}.png`.
- e2e (`apps/web/e2e/{executions,executions-real,projects}.spec.ts`): không tràn ngang ở 4 viewport, axe WCAG A/AA không lỗi critical/serious (3 màn + modal form action), luồng server thật: output tách stdout/stderr, đồng thời, tuần tự, hủy, rerun, lịch sử.

## Điểm rubric (ui-ux-owner)
| # | Tiêu chí | Lần 1 | Sau sửa |
|---|---|---|---|
| 1 Visual hierarchy | 4 | 4 |
| 2 Nhất quán DS | 4 | 4 |
| 3 Hiệu quả tác vụ | **3** | 4 (B1 đã sửa) |
| 4 Feedback & states | 4 | 4 |
| 5 Phòng ngừa & phục hồi | 4 | 4 (+ xác nhận Stop) |
| 6 Bàn phím & a11y | 4 | 4 |
| 7 Responsive/density | 4 | 4 |
| 8 Hiệu năng cảm nhận | 4 | 4 |

## Phát hiện đã xử lý
- **B1 (BLOCKING)**: UI khóa mọi nút Run khi project có execution chạy → không thể chạy đồng thời/tuần tự trong cùng project. Sửa: chỉ khóa nút của chính action đang queued/starting/running (lý do hiện bằng chữ + `aria-describedby`), tập execution active lấy từ `GET /executions/queue` (poll + realtime), panel Thực thi chọn được giữa nhiều execution; xóa record vẫn bị chặn khi bất kỳ execution nào chạy.
- N1 xác nhận (Popconfirm) khi Stop execution đang starting/running ở Executions/chi tiết/project detail (Stop một chạm ở danh sách Projects giữ nguyên theo SC-002); N2 căn trái link; N3 biến `--dwp-caution`; N4 chú thích Chạy lại dùng lệnh snapshot; N6 bỏ chữ trạng thái lặp + vùng `role="status"`; N10 modal form cuộn được, nút Lưu/Hủy luôn thấy; N11 cảnh báo khi xóa action đang chạy.

## Backlog UX-7 (không chặn)
N5 giữ bộ lọc/trang khi quay lại từ chi tiết; N7 trùng hàng đợi/lịch sử, thời lượng không tự tăng; N8 chuyển `OutputViewer` vào design system + `/_ds`; N9 phím tắt/Command Palette cho Executions; Esc/X đóng form dirty cần xác nhận; Enter không submit form action; skip link che nội dung khi focus sau điều hướng (chủ shell xác nhận).

**Kết luận: PASS** (sau khi sửa B1, mọi tiêu chí ≥4/5).
