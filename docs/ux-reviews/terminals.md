# UX gate — US3 Terminals (T035–T036) (2026-11-28)

Phạm vi: `/terminals` (tab phiên đặt tên được, chia ô/split, mở phiên mới chọn profile + thư mục con trong project, tìm kiếm/tạm dừng/copy/tải log, kết nối lại, trạng thái `exited`/`lost`/shell không khả dụng), ngăn kéo Profiles terminal, cài đặt hiển thị (scrollback, cỡ chữ, copy-on-select, chế độ screen reader), nút thoát focus ("Rời terminal"/Ctrl+Shift+M/Esc-Esc). Terminal trong bảng dưới của shell dùng cùng `TerminalPane` (xem `phase9.md`, T072).

Bằng chứng: ảnh `docs/ux-reviews/assets/terminals/` (44 ảnh: workspace, split, new-dialog, profiles, lost × dark/light × 1280/1024/768/390; xác nhận xóa phiên đã thoát × dark/light × 1280/390); e2e mocked `terminals.spec.ts` (28 test, gồm ma trận màn × 4 viewport × dark/light: không tràn ngang, axe WCAG A/AA không lỗi critical/serious) và **PTY thật** `terminals-real.spec.ts` (10 test, server thật + shell thật trên Ubuntu): nhập/xuất lệnh trong đúng thư mục project; tiếng Việt + màu ANSI + tìm kiếm + tải log; resize cửa sổ → PTY cùng cols/rows với xterm; Ctrl+C dừng lệnh foreground, shell vẫn dùng được; REPL (node, python3) rồi quay về shell; nhiều phiên/tab/đổi tên/split độc lập; reload giữ phiên, **không mất/trùng dòng** (marker đánh số); shell thiếu báo rõ lý do và **không thay shell khác**; `cwd` ngoài project (`..`, tuyệt đối, symlink) bị 403; đóng phiên (có xác nhận) dừng shell **và cả cây tiến trình nền**. Vitest: `packages/host/test/terminal/pty.test.ts` (32), `packages/modules/test/terminals/service.test.ts` (21), `apps/server/test/terminals/routes.test.ts` (26), `apps/web/test/terminals/*` (terminal-stream 24, terminal-model 21, terminal-theme 1).

## Điểm rubric (ui-ux-owner): lần 1 **PASS có điều kiện** (tiêu chí 5 = 3/5) → đã sửa → 4/4/4/4/4/4/4/5 — **PASS**
Lần 1 chỉ khác ở tiêu chí 5 (Phòng ngừa & phục hồi = 3); sau sửa tiêu chí 5 = 4. Điểm cuối: 1=4, 2=4, 3=4, 4=4, 5=4, 6=4, 7=4, 8=5.
- **B1 (BLOCKING, mất dữ liệu không xác nhận):** nút "Ẩn phiên" trên phiên đã thoát thực chất **xóa scrollback** của phiên mà không hỏi. Sửa: Popconfirm "Xóa phiên đã thoát" nêu rõ output sẽ bị xóa và không khôi phục được; đổi nhãn nút cho đúng hành vi (ảnh `terminals-delete-exited-confirm-*`; test mocked "closing asks first…").
- **N1 (bẫy phím):** textarea của xterm có `aria-describedby` nói cách thoát; thêm chord **Esc Esc** dự phòng (khi Ctrl+Shift+M bị trình duyệt chiếm) và nút "Rời terminal" bấm được. **N2:** banner "tạm dừng" nói rõ phím vẫn được gửi tới shell (chỉ màn hình đứng) — test "pausing says typed keys still reach the shell". **N3:** thông báo "không gửi được phím" khi mất kết nối chỉ hiện một lần (dedupe), phím gõ lúc ngắt **không** gửi lại sau đó. **N7** đã xử lý.

## Lỗi UI thật do e2e PTY phát hiện và đã sửa
Tab phiên **nhảy về phiên cũ** khi danh sách phiên được refetch. Lỗi chỉ lộ ra khi chạy với server + PTY thật. Đã sửa ở commit `254c800` (cùng commit thêm `terminals-real.spec.ts`); test nhiều phiên/tab/split trong spec thật bảo vệ hồi quy.

## Backlog UX-7
N4 chế độ screen reader khó thấy (nằm trong cài đặt hiển thị, không có chỉ báo trên thanh công cụ); N5 `TerminalPane` thiếu spec trên `/_ds` (component-specs); N6 màu xterm là hex cứng chưa đọc từ token (chỉ `terminal-theme.ts`, có ngoại lệ contrast đã ghi); N8 thiếu phím đặc biệt trên màn hình nhỏ (Esc/Tab/Ctrl/mũi tên); N9 (a) "Mở phiên mới cùng cấu hình" không dọn phiên `lost` cũ, (b) tab chưa có chấm trạng thái, (c) chưa có phím tắt toàn cục mở terminal mới/split, (d) vùng bấm 24px ở ≤768px.

## Giới hạn đã biết
- **Chưa kiểm screen reader thật** (NVDA/VoiceOver/Orca): chỉ có axe + `aria-describedby`/vùng `role=status` được assert.
- **Ctrl+Shift+M có thể xung đột phím tắt trình duyệt/hệ điều hành** (đã có Esc Esc và nút "Rời terminal" làm dự phòng); **Esc Esc không dùng được trong vim** (hai Esc là thao tác thật của vim) — dùng nút hoặc Ctrl+Shift+M.
- **Windows ConPTY chưa kiểm** (chỉ Ubuntu); replay scrollback không khôi phục màn hình phụ (alt-screen như vim/less sau reload hiện nội dung thô); PTY không sống sót khi backend restart → phiên `lost` (hiển thị trung thực, có nút mở lại/bỏ qua).
- WebGL xterm, IME chưa kiểm.
