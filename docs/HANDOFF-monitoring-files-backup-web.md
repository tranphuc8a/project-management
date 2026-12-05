# Handoff — US7 phía WEB (T063/T064 mocked)

Hợp đồng server: `docs/18-monitoring-files-backup-contract.md` (không đổi). Mọi thay đổi nằm trong `apps/web` (+ 1 dòng `title` trong `design-system/StatePanel.tsx`).

## Đã làm

- **API client** `src/api/{analytics,notifications,files,backup,profiles}.ts`: typed + query keys cho mọi endpoint docs/18. Search là GET query; restore body `{snapshot, token, acknowledgeActiveRuns?}`; outside-access body `{path, confirm:true}`; export secret luôn kèm `confirm=true`.
- **Tổng quan `/`** (`screens/overview`): alerts, executions (lỗi gần đây), processes/ports (nhãn live/last-known/unavailable), workspace, CPU/RAM/ổ đĩa với sparkline SVG thuần. Metric không đọc được -> `unavailable` hoặc `last-known` (kèm giờ), KHÔNG có số giả. Liên kết alert/failure/notification tới `/executions/:id?seq=N` (prefetch `GET /analytics/executions/:id`; click quá sớm thì chờ rồi mới điều hướng).
- **SC-004**: `OutputViewer` nhận `focusSeq` (từ `?seq=`), đánh dấu dòng bằng nhãn "Dòng lỗi đầu tiên" + viền + `aria-current`, tắt tự cuộn đuôi, mở rộng cửa sổ render nếu dòng nằm ngoài; dòng đã bị xoay vòng thì có ghi chú. Không có `?seq=` -> hành vi cũ.
- **Thông báo**: chuông + số chưa đọc ở header (`NotificationBell`, realtime topic `notifications` + polling 10s khi ws rớt / 60s khi ws sống), màn `/notifications` (lọc mức/chưa đọc/project, đánh dấu đã đọc, phân trang cursor), preferences global + theo project, giao trình duyệt opt-in. `Notification.requestPermission` chỉ gọi từ công tắc của người dùng; mỗi thông báo mới được thử hiện rồi báo `{permission, shown}`; denied/unsupported/default hiển thị "Chưa gửi thông báo trình duyệt vì ..." (không khẳng định đã gửi).
- **Files `/files`**: chọn project, duyệt thư mục, tìm tên/nội dung (giới hạn 100, nêu truncated), editor text có số dòng, lưu kèm etag, 409 -> hộp thoại xung đột (xem bản đĩa / tải lại / ghi đè có tick xác nhận), tạo file mới (etag null), bản sao phục hồi + khôi phục có Popconfirm, nhị phân/quá lớn/blocked/symlink/.git chỉ đọc, mở trong editor ngoài (không thay thế editor), mở file ngoài project qua một hộp thoại cấp quyền MỘT LẦN, cảnh báo thay đổi chưa lưu.
- **Settings `/settings/{appearance,profiles,editors,backup}`**: giao diện, profile ứng dụng (activate hiển thị applied/unavailable), editor ngoài CRUD + kiểm tra, sao lưu: export mặc định không secret (kèm secret cần tick + audit), validate/preview/restore bằng token, lỗi giữa chừng "dữ liệu cũ nguyên vẹn", danh sách backup/pre-restore, cảnh báo env override không cờ secret.
- Shell: `AppLink` (anchor thật), navigation thêm Files (`g f`) + Thông báo (`g i`), mọi `/settings/*` sáng mục Settings.

## Kiểm thử

- Vitest `apps/web`: 23 file / 319 test xanh (mới: overview-model, notifications-model, browser-notify, files-model, settings-model, output-focus, api/monitoring-files-backup). eslint, prettier, typecheck sạch.
- E2E mocked: `apps/web/e2e/monitoring-files-backup.spec.ts` (31 test + ma trận dark/light x 1280/1024/768/390 cho 11 màn: không tràn ngang, axe không critical/serious, 88 ảnh ở `docs/ux-reviews/assets/monitoring-files-backup/`) + `monitoring-files-backup-support.ts` (kế thừa `MockApi`; `support.ts` thêm mock mặc định `GET /notifications/unread-count` vì chuông gọi ở mọi trang). SC-004 kiểm bằng e2e: 1 thao tác (click link alert), < 5 s tới dòng lỗi đầu trong viewport.
- Chạy cùng executions/processes-ports/environments-git/workspaces-workflows (mocked): 155 test, 154 xanh; 1 ma trận workspaces (light) quá giờ do máy tải (`page.goto ERR_ABORTED`) và xanh khi chạy lại riêng.
- Chạy lại: tạo config Playwright tạm (Vite cổng riêng, `outputDir` trong /tmp, `channel: 'chrome'`, `testMatch` = spec), đặt `UX_EVIDENCE_DIR` để ghi ảnh.

## Lưu ý kỹ thuật

- Nút OK của Modal antd giữ icon loading (đang animate thoát) trong cây truy cập một lúc: e2e chọn nút OK bằng `.ant-modal-footer .ant-btn-primary`, không dùng tên chính xác.
- Mục Settings dùng danh sách link (không dùng antd Tabs) vì Tabs ở 390px thêm nút "more" trong tablist -> axe `aria-required-children`.
- `aria-label` của nút/link luôn bắt đầu bằng chữ hiển thị (axe `label-content-name-mismatch`).

## Chưa kiểm chứng

- Chưa chạy với server THẬT (không có spec `*-real`); thông báo trình duyệt chỉ kiểm bằng Notification giả.
- Chưa duyệt bằng screen reader thật; sparkline chỉ có alt text tóm tắt.
- `docs/STATUS.md`, `tasks.md` không đụng tới.

## Sau cổng UX (B1/B2/N1-N4/N8)

- B1: `registerNavigationGuard` trong `shell/navigation.tsx` (navigateTo, AppLink, chuông, palette, `g x`, Back/Forward); FilesScreen đăng ký khi dirty và dùng chung hộp "Bỏ thay đổi chưa lưu?".
- B2: Overview — nguồn `unavailable` hiện "—" + "Không xác định được…", `last-known` ghi giờ lần đọc cuối; chỉ nguồn live mới được nói "Không có cổng xung đột".
- N1 save dùng nội dung đã gửi, textarea khóa khi đang lưu; N2 restore lỗi -> bỏ preview cũ (ACTIVE_RUNS tự xem trước lại); N3 xác nhận mở file ngoài bị xóa sau khi dùng + nêu đường dẫn; N4 cảnh báo secret mất; N8 câu xóa profile.
