# Bàn giao Phase 10 (thiết kế lại bố cục + i18n) — tóm tắt cho phiên sau

Nhánh `feat/portal-us1-us7`. **Chưa push** (người dùng tự push để chạy CI Windows).

## Đã xong (Ubuntu)
- LR-0..LR-3, LR-6: bố cục chung (Page/PageBar/Tray/Panel/TabStrip/MasterDetail), Bảng dưới v2, Focus/Fullscreen.
- LR-4a–d: ListView v2 (toolbar 1 hàng, cột ẩn/hiện/đổi thứ tự, 4 cỡ) cho mọi màn danh sách.
- LR-I0, I1a, I1b: i18n vi/en tự viết (từ điển `apps/web/src/i18n/locales/{vi,en}`), lớp lỗi theo `details.errorCode`, ratchet `check:i18n` = 0, ESLint `no-restricted-syntax` mức error.
- LR-5a–d: Git v2 (6 tab, ảo hóa 10.000 commit/3.000 file, diff 2 cột, Stash master-detail, so sánh ref, xung đột tự mở tab).
- LR-7 (T090): `e2e/layout.spec.ts`, AC-1..13 đạt; báo cáo `docs/ux-reviews/phase10.md` (+14 ảnh).
- Cổng: typecheck, lint, vitest toàn repo (2.295 test), Playwright chuẩn 584 test đều xanh.
- `start.sh` sửa chạy qua `npm run dev` (lỗi `npm_execpath`).
- Không thêm thư viện nào.

## Còn mở
- **T070** Windows CI: người dùng push → xem CI. **T071**: thử với người dùng thật.
- Kiểm thủ công (mục 5 `phase10.md`): Ctrl+Shift+F/Enter/S/L trên Chrome/Edge/Firefox/Windows, Fullscreen API thật, screen reader, màn cảm ứng 390px.
- Nợ nhỏ: 64 chỗ `dwp-project-panel`/`dwp-exec-panel` → `<Panel>`; 2 Tabs antd (EnvironmentsScreen, AdvancedHarness) → TabStrip; `ListToolbar` cũ còn dùng ở RepositoriesScreen và demo `/_ds`; baseline AC-3 chưa có vùng danh sách.
- RepoBar bị ẩn khi Focus (Đồng bộ/Fetch chỉ dùng sau khi Esc).
- Nội dung sự kiện workspace (`projectName: reason`) và `run.error` workflow vẫn là chuỗi thô từ server.
- Backlog: blame UI, rebase -i kéo-thả, remap phím qua profile, Splitter cho pane terminal, tìm trong OutputViewer, WS cho tiến độ clone.

## Lưu ý chạy test
Máy tải cao: chạy Playwright theo nhóm, `PLAYWRIGHT_CHANNEL=chrome`, port riêng, workers 1. Test quá hạn lúc tải thường đạt khi chạy riêng.
