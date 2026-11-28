# UX gate — US6 Workspaces & Workflows (2026-11-28)

Phạm vi: `/workspaces`, `/workspaces/:id` (editor member + phụ thuộc theo lớp topo, readiness, Start/Stop, bảng trạng thái realtime, run/lịch sử), `/workflows`, `/workflows/new|:id` (editor node + JSON + Validate), `/workflow-runs/:runId` (trạng thái node, output lười, Hủy).

Bằng chứng: ảnh `docs/ux-reviews/assets/workspaces-workflows/` (72 ảnh); e2e mocked `workspaces-workflows.spec.ts` (29 test gồm ma trận 9 màn × 4 viewport × dark/light: không tràn ngang, axe WCAG A/AA không lỗi critical/serious; SC-003 trạng thái hiện ≤1s sau sự kiện) và server thật `workspaces-workflows-real.spec.ts` (9 test: workspace 5 service kim cương, partial failure → blocked, dừng ngược, xóa workspace không dừng service, chu trình, workflow A→(B,C)→D + output passing, điều kiện failure, hủy cả cây tiến trình, target từ xa bị từ chối).

## Điểm rubric (ui-ux-owner): 4/4/4/4/4/4/4/4 — **PASS có điều kiện → đã đáp ứng**
Điều kiện đã xử lý: F1 (lý do blocked/skipped/failed hiện tiếng Anh từ server → UI map sang tiếng Việt + fixture e2e dùng chuỗi server thật), F2 (kết quả Validate bị xóa khi bản nháp thay đổi). Làm thêm: F5 (bỏ câu "không lưu gì" sai), F6 (đồng hồ thời lượng chỉ chạy khi active, thiếu endedAt hiện "—"), F8 (nhãn Select điều kiện gọn).

## Đặc biệt
Đồ thị theo lớp đọc được bằng chữ ("Lớp n · sau lớp n-1", "phụ thuộc vào: …"), không dựa vào màu/mũi tên; Popconfirm Stop nêu thứ tự dừng ngược; xóa workspace nói rõ không dừng service đang chạy.

## Rủi ro / backlog UX-7
- **SC-003 sát ngưỡng:** e2e thật đo 877–918 ms (máy tải ~9, dev build; lần đầu 1369–1920 ms fail) — phần lớn do phía trình duyệt; theo dõi trên build production.
- Cột "Lớp" của run **stop** hiển thị theo layer khởi động (web = Lớp 3) trong khi mock giả định đảo ngược; quyết định server hay UI sửa.
- F3 cảnh báo thoát khi editor workflow chưa lưu; F4 hoàn tác xóa node; F7 Popconfirm Stop nêu "đang chạy X/N" + lý do nút Dừng bị khóa; F9 phím tắt/palette Start/Stop/Chạy workflow; F10 danh sách workspace gọi N query status (cần endpoint tổng hợp), nút Chạy workflow không khóa chéo dòng.
- Văn bản node bị bỏ qua khi hủy ("run đã bị hủy" vs "run cancelled") giữa server/docs/mock chưa đồng bộ.
