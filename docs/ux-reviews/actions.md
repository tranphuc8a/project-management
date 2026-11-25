# UX gate — Wave 2b · web-actions (Tab Actions + Action Config)

> Phạm vi: `projects/:id/actions` (tab của Project Detail), `projects/:id/actions/new`, `projects/:id/actions/:aid` — **dữ liệu thật** (REST `/projects/:id/actions`, `/actions/:id`, `/env-profiles`, `/fs/browse`, `/projects/:id/modules`), không mock. Run/Lưu & Chạy là Phase 3 (disabled kèm lý do). Reviewer: agent web-actions tự chấm theo `docs/08-ux-governance.md` §5; người duyệt cuối là `ui-ux-owner`.

## 1. Bằng chứng
| Loại | Kết quả | Vị trí |
|---|---|---|
| Vitest (project `web`) | **3 file, 52 test pass**: `models.test.ts` (21: form-model, validate, preview, list-model) · `ActionsTab.test.tsx` (12) · `ActionConfigScreen.test.tsx` (19). Dùng `fetch` stub theo contracts + `http`/TanStack Query thật (không mock module) | `apps/web/test/actions/**` |
| Playwright, server THẬT + Chrome hệ thống | **19 test** (13 luồng + 6 ảnh/axe): project/repo git thật tạo qua REST, đọc lại dữ liệu từ server để xác nhận (thứ tự, xóa, nhân bản, args/cwd/env/retry sau lưu + reload) | `apps/web/e2e/actions.spec.ts` |
| Ảnh dark + light × 1280/1024/768 | list, list-empty, config-new, config-edit (+ config-errors ở 1280, config-edit-preview ở 768) | `apps/web/e2e/screenshots/actions/` (gitignored) |
| axe (wcag2a/2aa/21a/21aa/22aa) | **0 critical/serious** trên mọi ảnh ở trên + trạng thái rỗng + env resolve. Loại trừ có chủ ý: breadcrumb của shell Header (xem §4-A) | trong `actions.spec.ts` |
| Tràn ngang | `#main-content` không tràn ngang ở 1280/1024/768 (assert trong test ảnh) | `actions.spec.ts` |
| Typecheck / lint | `tsc -p apps/web` không lỗi ở file của vùng; `eslint` vùng actions sạch; `token-compliance` (không hex/px lệch lưới/UI lib thứ hai) | — |

## 2. Hành vi đã kiểm chứng bằng chạy thật
- **Tab Actions:** nhóm theo Loại/Module/Danh sách; lệnh mono lấy từ `commandPreview` của server (lệnh lỗi → icon cảnh báo + tooltip lý do); tìm mờ + phím `/`; Run **aria-disabled** (focus được, tooltip "Có ở Phase 3" hiện cả khi focus bàn phím, click không làm gì); sắp xếp bằng nút ↑↓ hoặc `Alt+↑/↓` (cập nhật lạc quan, ghi `sortOrder` cho 2 action đổi chỗ, focus giữ nguyên sau khi dựng lại hàng); nhân bản (toast + "Mở cấu hình"); xóa qua ConfirmDialog nêu hệ quả cụ thể (action nào bị gỡ khỏi pre/post), mặc định focus **Hủy**, gửi `?confirm=true`, lỗi xóa giữ dialog mở; `E` mở cấu hình, `Del` xóa.
- **Action Config:** form 1 trang 2 cột + Preview sticky (1024: preview xuống dưới form; ≤800px: Segmented Form|Preview); template theo loại; mọi trường FR-02 (tên, mô tả, loại, module, executable, args có thêm/xóa/đổi chỗ + `Alt+↑/↓`, shell + cảnh báo rủi ro command injection, cwd tương đối + bộ chọn thư mục `/fs/browse` đổi về đường dẫn tương đối, env profile từ `GET /env-profiles` (global + project), env override + cảnh báo **không đặt secret**, port, timeout (giây), mode, output, confirm, pre/post, điều kiện thành công/thất bại exit code + regex, retry + backoff).
- **Validate:** inline theo trường (chỉ hiện sau khi chạm/sửa trường hoặc sau khi bấm Lưu); gắn `aria-invalid` + `aria-describedby`; chặn vòng pre/post và tự tham chiếu ở client **trước khi gọi server** (nêu rõ vòng); lỗi server → ánh xạ về đúng trường (zod `issues` theo `path`, lỗi ngữ nghĩa theo nội dung thông báo), Alert chung ở đầu form, giữ nguyên dữ liệu đã nhập, lỗi server biến mất khi sửa lại trường đó.
- **Dirty/rời trang:** chấm "Chưa lưu/Đã lưu"; `useBlocker` + `beforeunload`; Hủy/Esc đi qua cùng cổng xác nhận (không dirty thì đi thẳng); `Ctrl+S` lưu; `Alt+P` focus preview.
- **Preview:** bản đã lưu = `commandPreview` của server (cwd đã resolve + cảnh báo); bản nháp = dựng từ field (quy tắc nháy POSIX giống `display` của server), đánh nhãn "Bản nháp · chưa lưu"; debounce 400ms + `aria-live=polite`. Env resolve (`GET /env-profiles/:id/resolved?project&action`): bảng biến theo nguồn, **secret luôn `••••••`** (test e2e khẳng định giá trị secret không xuất hiện trong DOM), cảnh báo thiếu biến bắt buộc.
- **Offline (`useShellConnection`):** Thêm/Xóa/Nhân bản/Sắp xếp/Lưu bị khóa kèm lý do; danh sách vẫn xem được; dữ liệu đang nhập được giữ.

## 3. Bảng điểm (1–5)
| # | Tiêu chí | Tab Actions | Action Config | Ghi chú chính |
|---|---|---|---|---|
| 1 | Visual hierarchy | 4 | 4 | h1 20px → nhãn nhóm 11px uppercase → nội dung 13px; nhóm bằng hàng nền nhạt, không Card. Config: 4 section có tiêu đề, preview cột phải sticky |
| 2 | Consistency với DS | 4 | 4 | Chỉ antd 6 + component DS (PageHeader, FilterBar, ConfirmDialog, EmptyState/ErrorState/Skeleton, KeyHint, toast). Ngoại lệ có chủ ý: Run "aria-disabled" tự dựng bằng class vì antd `disabled` không focus được |
| 3 | Task efficiency | 5 | 4 | Mở cấu hình 1 click/`E`/Enter; sắp xếp 1 click/`Alt+↑↓`; nhân bản 2 click; tạo từ template: chọn template → Lưu (3 thao tác). Config dài (4 section) nhưng không phải cuộn ngang |
| 4 | Feedback & states | 4 | 5 | Đủ loading (skeleton đúng layout)/empty (CTA)/error (Thử lại + mã lỗi)/offline/success (toast)/disabled có lý do/404. Config thêm: Đã lưu/Chưa lưu, nhãn nguồn preview |
| 5 | Prevention & recovery | 4 | 5 | Xóa có hệ quả cụ thể (chưa có Undo vì API chưa có khôi phục — đã nêu "Nhân bản trước nếu muốn giữ"); Config: validate inline + chặn vòng trước khi gọi server, cảnh báo shell/secret, cổng rời trang, giữ dữ liệu khi lỗi |
| 6 | Keyboard & a11y | 4 | 4 | axe 0 critical/serious; roving theo link tên; Run focus được; label `htmlFor`; lỗi `aria-describedby`; tooltip mở bằng focus; focus trả lại sau sắp xếp / về trường lỗi đầu tiên khi lưu hỏng. Còn thiếu: xem G-A3 |
| 7 | Responsive/density | 4 | 4 | 1280 đủ cột; 1024 ẩn Env; Config 2 cột → 1 cột + preview dưới (≤1100) → Segmented Form/Preview (≤800); không tràn ngang |
| 8 | Performance cảm nhận | 4 | 4 | Route lazy; sắp xếp lạc quan; preview debounce; chưa virtualize bảng (mục tiêu < vài chục action/project) |

**Gate: PASS (tự chấm)** — không tiêu chí <4. Điều kiện: xử lý §4-A (lỗi DS/shell phát hiện qua axe).

## 4. Lỗi/khoảng trống phát hiện khi chạy thật
**A. Ngoài vùng của web-actions (cần chủ sở hữu xử lý)**
1. **Tooltip dark không đạt contrast** (`color-contrast` serious): `theme.ts` đặt `colorTextLightSolid` dark = `#0d1117` trong khi `Tooltip.colorBgSpotlight` dark = `#2d333b` → chữ tooltip tối trên nền tối (axe bắt được khi tooltip nút Lưu đang mở ở dark). Light đúng (nền tối + chữ trắng). Đề xuất: component token `Tooltip: { colorTextLightSolid: <chữ sáng> }` cho dark. Ảnh hưởng mọi tooltip, gồm "Có ở Phase 3". (`ui-ux-owner`)
2. **Breadcrumb của shell Header** (`shell.module.css .crumbs`): ở route con của project, link "Projects" vi phạm `target-size` (serious) và crumb dài (id project) bị xuống dòng đè lên header. Test của vùng này loại breadcrumb khỏi quét axe để không che lỗi của chính màn hình. (`ui-ux-owner`)
3. **Race bootstrap phiên:** `?token=` bị xóa khỏi URL *trước khi* `POST /auth/session` xong, App render và bắn query ngay → lần mở đầu có thể nhận 401 (`UNAUTHORIZED`) và ErrorState không tự thử lại (4xx không retry). Test phải chờ cookie `dwp_session`. Đề xuất: chặn render (hoặc `invalidateQueries`) khi `bootstrapAuth` xong. (agent api/shell)
4. `DWP_DEV_UI_PORTS` từng không hoạt động (regex server thiếu `\d`) → 403 ở cổng Vite phụ; coordinator đã sửa trong lúc làm.

**B. Trong vùng — đã sửa trong lúc làm (chỉ thấy khi chạy thật)**
1. Cú pháp biến mẫu là `{{port}}` (core `template.ts`), không phải `${port}` như đã định → sửa hint + preview + seed.
2. Tab Actions: `colSpan` của hàng nhóm đếm thừa cột làm bảng chỉ rộng ~80% và chữ cột Env chồng lên Port → sửa theo số cột thật + ellipsis.
3. Form.Item của antd luôn chừa 24px cho `extra` rỗng → khoảng cách giữa trường quá lớn → chỉ truyền `extra` khi có nội dung.
4. `requiredMark="optional"` thêm chữ "(optional)" tiếng Anh vào tên truy cập → dùng dấu `*` mặc định.
5. Sắp xếp: nút bị `disabled` trong lúc đang lưu làm mất focus → đợi hết trạng thái lưu rồi mới trả focus (rơi về link tên nếu nút ở biên).
6. Link `Env profile` trong Alert: chỉ khác màu (axe `link-in-text-block`) → gạch chân.
7. Hint dài bị cắt `…` do dùng chung class ellipsis → tách class.
8. Lỗi chỉ hiện khi blur: gõ rỗng ở hàng args/biến/điều kiện/retry không báo ngay → đánh dấu "đã chạm" ngay khi gõ.

**C. Khoảng trống còn lại**
- G-A1: Chưa có "Chạy detector" ở tab rỗng (wireframe §3) — cần API detect cho project đã đăng ký; hiện chỉ có "Tạo action".
- G-A2: Chưa có Undo sau khi xóa (API không có khôi phục); chưa có kéo-thả (thay bằng nút + `Alt+↑/↓` có bàn phím).
- G-A3: antd `Select` không đưa `aria-invalid` xuống ô nhập (chỉ có viền đỏ + thông báo kế bên); chưa kiểm bằng NVDA/VoiceOver thật.
- G-A4: Kiểm tra "lệnh tồn tại trong PATH / port bận" của wireframe chưa có (cần API ở Phase 3); "Kiểm tra" hiện chỉ tóm tắt validate. Env resolve chỉ có cho action đã lưu và không dirty.
- G-A5: Phím tắt của màn này (`/`, `E`, `Del`, `Alt+↑↓`, `Ctrl+S`, `Esc`, `Alt+P`) chưa có trong `shortcutDefs` của shell (file thuộc ui-ux-owner) nên chưa hiện ở trang phím tắt / cheat sheet `?`.
- G-A6: `Ctrl+Enter` "Lưu & Chạy" chưa gán (Run ở Phase 3).
