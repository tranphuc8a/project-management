# UX gate — US7 Dashboard, Thông báo, Files, Settings/Backup (2026-11-28)

Phạm vi: `/` (Tổng quan), chuông + `/notifications`, `/files`, `/settings/{appearance,profiles,editors,backup}`.

Bằng chứng: ảnh `docs/ux-reviews/assets/monitoring-files-backup/` (88 ảnh); e2e mocked `monitoring-files-backup.spec.ts` (42 test gồm ma trận 11 màn × 4 viewport × dark/light: không tràn ngang, axe WCAG A/AA không lỗi critical/serious) và server thật `monitoring-files-backup-real.spec.ts` (12 test: SC-004 ≤2 thao tác/<5s tới dòng lỗi đầu tiên đúng seq/stderr; thông báo trình duyệt bị từ chối không khẳng định đã gửi, `deliveredVia=in-app`; sửa file + bản sao phục hồi + khôi phục; xung đột etag; traversal/symlink/`.git` bị chặn; editor ngoài unavailable không thay thế; SC-009 export mặc định 100% không secret, includeSecrets thiếu confirm → 412; snapshot hỏng/schema lạ bị từ chối; token khác snapshot bị từ chối; restore thật về đúng trạng thái export + `pre-restore-*.json`; restore khi có execution chạy bị chặn).

## Điểm rubric (ui-ux-owner): lần 1 tiêu chí 5 = 3/5 → đã sửa → 4/5 cả 8 tiêu chí — **PASS**
- **B1 (BLOCKING, mất dữ liệu):** bản nháp file dirty bị mất khi điều hướng trong app. Sửa: `registerNavigationGuard` ở shell (navigateTo/AppLink/menu/chuông/palette/phím `g x`/Back-Forward đều hỏi); FilesScreen đăng ký guard khi dirty, Modal "Bỏ thay đổi chưa lưu?".
- **B2 (BLOCKING, hiểu nhầm):** Overview hiện số 0 và "Không có cổng xung đột" khi nguồn không đọc được. Sửa: `unavailable` → "—" + "không xác định được"; `last-known` → kèm giờ đọc cuối và không khẳng định; chỉ `live` mới được nói "Không có…".
- Cũng đã sửa: N1 (draft closure khi lưu), N2 (restore lỗi → hủy preview, ACTIVE_RUNS tự xem trước lại), N3 (cấp quyền ngoài project: tick lại mỗi lần, nêu đường dẫn), N4 (cảnh báo secret sẽ mất), N8 (câu xóa profile).

## Backlog UX-7
N5 sparkline lỗi tải vs chưa có mẫu + ghi khoảng thời gian; N6 khôi phục từ danh sách backup chưa cuộn/focus tới RestorePanel; N7 đọc lại quyền thông báo khi focus, `onerror` của Notification, nhãn "đánh dấu tất cả đã đọc" khi đang lọc mức; N9 cảnh báo portal chạy chương trình editor ngoài; kiểm Back khi dirty (chỉ mới kiểm Forward); chuỗi tiếng Anh do server trả hiện nguyên văn (`unavailableReason` của editor, `consequences`/`errors` của preview/validate restore).

## Giới hạn đã biết
Thông báo trình duyệt "denied" mới kiểm bằng stub `Notification`; chưa kiểm screen reader thật; export mặc định vẫn kèm giá trị `env_overrides` của action/member (không có cờ secret) — UI đã cảnh báo.
