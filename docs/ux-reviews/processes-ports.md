# UX gate — US4 Processes & Ports (2026-11-28)

Phạm vi: `/processes` (managed/orphan/lost/unmanaged, cây process, dừng kèm xác nhận), `/ports` (cổng lắng nghe, kiểm tra + gợi ý, binding), hộp thoại preflight xung đột cổng khi chạy action.

Bằng chứng: ảnh `docs/ux-reviews/assets/processes-ports/`; e2e `apps/web/e2e/processes-ports.spec.ts` (31 test: overflow + axe WCAG A/AA không lỗi critical/serious dark/light × 4 viewport; SC-005 đổi cổng ≤2 thao tác; unmanaged cần xác nhận + `acknowledged` + `expectedStartTicks`; protected/lost không có nút dừng).

## Điểm rubric (ui-ux-owner): 4/4/4/4/4/4/4/4 — **PASS**, không BLOCKING.

Đã sửa ngay: N3 (hộp thoại dừng process managed/orphan không autofocus nút "Dừng": `autoFocusButton="cancel"`).

## Backlog UX-7
N1 spacing cứng ngoài token + trần độ sâu thụt lề; N2 phím tắt `G` cho Processes/Ports; N4 nêu số process con sẽ bị dừng; N5 cảnh báo khi `startTicks` null (không xác minh được danh tính; backend nên từ chối); N6 lý do chặn dừng chỉ cho trình đọc màn hình (thêm tooltip/`title`); N7 ngữ nghĩa cây + "con của pid X"; N8 bỏ `placeholderData` khi đổi scope, cân nhắc bảng ảo; N9 căn nút trong Alert, chụp lại ảnh conflict sau animation; N10 bỏ mã nội bộ khỏi tiêu đề lỗi binding, Esc/X form dirty, toast Hoàn tác khi "Đổi cổng của action".
