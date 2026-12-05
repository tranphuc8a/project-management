# Bàn giao v1.1 (2026-12-05)

Trạng thái: PR #2 (feedback r3) và PR #12 (Terminal tương tác, DAG D7a/D7b) đã merge vào `main`. CI xanh (verify ubuntu/windows, e2e 1–4/4). Ghi chú phát hành: `CHANGELOG.md` mục `[1.1]`.

## Việc còn lại cho người dùng
- Tạo tag `v1.1` và đăng GitHub Release (nội dung lấy từ CHANGELOG `[1.1]`).
- Kiểm tay: ConPTY trên Windows (chưa kiểm chứng), NVDA/Orca, cảm ứng, High Contrast, kéo cạnh trên đồ thị lớn, 409 thật.

## Backlog đã biết
- UI chưa hiển thị lỗi frame WS (`NOT_RUNNING`/`RATE_LIMITED`).
- Terminal: bảng phím tắt và cổng ui-ux-owner.
- Gantt chưa tách theo attempt; đường găng `on_ready` chỉ xấp xỉ; chưa ảo hóa hàng khi ≥200 node.
- Thông báo chưa có công tắc theo loại; Import chỉ vào được từ thanh Run của workspace; hộp Plan chưa chọn phạm vi; chưa tích hợp Backup (§2.8).
- Chờ quyết định: DAG P2 (`docs/design/17-workspace-dag-p2-plan.md`), đề xuất làm D8a (TCP readiness) trước; node Workflow rủi ro cao.

## Lưu ý vận hành
- Chỉ người dùng merge vào `main`; branch protection yêu cầu verify + e2e 1–4/4.
- Agent giao việc ≤30–40 phút; chạy e2e đầy đủ một lần ở cổng cuối.
- Dùng `tsc --noEmit -p`, không `tsc -b`. Vitest có vài test nhạy thời gian khi máy tải cao (git/routes, workspaces/routes, performance/output, host/terminal/pty) — chạy riêng thì đạt.
- Chi tiết: `docs/handoff-tp1.md`, `handoff-tp2.md`, `handoff-fb-d7a.md`, `handoff-fb-d7b1.md`, `handoff-fb-d7b2.md`, `handoff-feedback-r3.md`.

## Bắt đầu phiên sau (checklist)
1. `git checkout main && git pull`; xác nhận PR #13 đã merge và tag/Release `v1.1` đã đăng (`gh release view v1.1`).
2. Đọc `docs/STATUS.md` và file này; chạy `npm ci && npm run typecheck && npm run lint`.
3. Hỏi người dùng chọn hướng tiếp theo (mặc định đề xuất): **D8a — readiness theo cổng TCP** (`docs/design/17-workspace-dag-p2-plan.md`, ~2–3 ngày, rủi ro thấp; cần migration dựng lại CHECK của cột `readiness`, có rollback). Có thể làm kèm `exclusiveGroup`.
4. Hoặc xử lý backlog nhỏ trước: hiển thị lỗi frame WS trong UI terminal, bảng phím tắt terminal.
5. Chia việc thành gói ≤30–40 phút cho agent; e2e đầy đủ chỉ chạy một lần ở cổng cuối. Nhánh mới từ `main`, mở PR draft, người dùng merge.
