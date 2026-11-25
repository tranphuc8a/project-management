# UX gate — UX-1: 3 prototype (Overview · Projects · Terminal Workspace)

> Phạm vi: prototype bằng **dữ liệu giả** (`apps/web/src/screens/_mock/**`), chưa nối backend. Reviewer: `ui-ux-owner` (tự chấm — người duyệt cuối là người dùng). Rubric: `docs/08-ux-governance.md` §5 (mỗi tiêu chí ≥4, không tiêu chí nào ≤2).
> Kết luận: **PASS có điều kiện cho giai đoạn prototype** — không tiêu chí nào <4; các khoảng trống còn lại (mục 5) phải đóng ở Phase 2–3 khi nối dữ liệu thật.

## 1. Bằng chứng
| Loại | Kết quả | Vị trí |
|---|---|---|
| Playwright (Chrome hệ thống, `channel: 'chrome'`) | **93/93 pass** trong một lượt chạy liên tục (flows 26 · shots 58 · tokens 9), ~8 phút, 3 worker | `apps/web/e2e/{flows,shots,tokens}.spec.ts` |
| Screenshot dark + light × 1280/1024/768 | 7 màn × 2 theme × 3 viewport = 42 ảnh; thêm 16 ảnh trạng thái (loading/empty/error/offline × Overview/Projects × 2 theme) | `apps/web/e2e/screenshots/*.png` (**không commit**, `e2e/.gitignore`) |
| axe-core (wcag2a/2aa/21a/21aa/22aa) | **0 vi phạm** (mọi mức: critical/serious/moderate/minor) trên 42 trang = 7 màn × 2 theme × 3 viewport; 16 trang trạng thái (loading/empty/error/offline × Overview/Projects × 2 theme) assert 0 critical + 0 serious. Ngưỡng của test chặt hơn yêu cầu (“0 critical”): fail cả `serious` | `apps/web/e2e/screenshots/axe-*.json` (sinh khi chạy, không commit) |
| Vitest web | 23 file, 230+ test pass (gồm test hạ tầng `api/` của agent khác) | `apps/web/test/**` |
| Kiểm chứng token trong trình duyệt thật | control cao 24/28/32 (compact), 32 (comfortable); body 13px; Inter + JetBrains Mono đã tải; primary/nền/chữ/viền control đúng bảng cả 2 theme; focus ring 2px primary; heading ≤20px; `.ant-card` chỉ ở `/projects`; reduced-motion tắt pulse + transition 0s | `e2e/tokens.spec.ts` |
| Contrast từ token thật | 188 cặp, 0 FAIL, 1 ngoại lệ có chủ ý (ANSI black dark, xterm `minimumContrastRatio 4.5`) | `npx tsx apps/web/scripts/contrast.mjs` |
| Token compliance | 0 hex/rgb ngoài `theme.ts`, CSS chỉ px thuộc lưới 4px, không thư viện UI thứ hai | `test/token-compliance.test.ts` |

Luồng thật đã chạy bằng Playwright (không chỉ render): skip-link → main; landmark; `g`+chữ cho cả 11 màn; `?`; Ctrl+B/`Ctrl+\``/Ctrl+, (nhớ sau reload); đổi theme; palette (Ctrl+K → gõ → Enter, tiền tố `#` `>` `?`, Tab đổi chế độ, rỗng, lệnh nguy hiểm qua ConfirmDialog); Projects (Run/Stop/Build 1 click, build lỗi → “Xem lỗi” → `/executions/1042`, disabled có lý do, offline, tìm fuzzy + `/`, roving + F/F5/Shift+F5/Enter, xóa + Undo, list + bulk); Terminal (xterm thật: gõ lệnh, nhận output, Ctrl+F, Ctrl+K thuộc shell nhưng Ctrl+Shift+P mở palette, Ctrl+Shift+M thoát focus, split, reconnect, spawn-error, profile unavailable, đóng pane có xác nhận); `/_ds` (reveal tự ẩn, typed-confirm, dark+light cạnh nhau).

## 2. Bảng điểm (1–5)
| # | Tiêu chí | Overview | Projects | Terminals | Ghi chú chính |
|---|---|---|---|---|---|
| 1 | Visual hierarchy | 4 | 4 | 4 | h1 20px/600 → nhãn section 11px uppercase → nội dung 13px; stat row không Card; Project card: tên 14/600, trạng thái tint, viền trái 2px theo trạng thái. Terminals: header pane 24px, pane active có gạch dưới + viền 2px primary |
| 2 | Consistency với DS | 5 | 4 | 4 | Chỉ antd 6 + component DS; `StatusTag` là nguồn trạng thái duy nhất (test token-compliance). Terminals dùng Tabs `card` + xterm đọc token (ANSI, selection, cursor) |
| 3 | Task efficiency | 4 | 5 | 4 | Projects: Build/Run/Stop **1 click** trên card hoặc **1 phím** (F5/Shift+F5/Ctrl+Shift+B) — S1 đạt. Overview: Xem lỗi / Chạy lại / Run favorite 1 click. Terminals: Ctrl+Shift+T, Split 1 click (≤3 click cho mọi tác vụ chính) |
| 4 | Feedback & states | 4 | 5 | 4 | Có đủ loading (skeleton đúng layout)/empty/error (có Thử lại + mã lỗi)/disabled (kèm lý do)/success (toast)/stale-offline. Projects thêm: Building/Starting, port conflict, thư mục mất, không phải repo Git. Terminals: connecting/reconnecting/disconnected/exited/spawn-error + “Đã kết nối lại” 2s |
| 5 | Prevention & recovery | 4 | 4 | 4 | Xóa project: ConfirmDialog nêu hệ quả + Undo 10s; Stop hàng loạt & “Dừng tất cả” (palette) đều confirm, mặc định focus = Hủy; offline khóa hành động ghi kèm lý do; đóng terminal đang chạy phải xác nhận. Chưa có preview “lệnh sẽ chạy” (thuộc màn Action Config) |
| 6 | Keyboard & a11y | 4 | 4 | 4 | axe **0 critical / 0 serious** trên 58 trang×theme×viewport/trạng thái; landmark + skip-link; roving tabindex; focus ring 2px; trạng thái = icon+nhãn+màu; terminal có lối thoát focus (Ctrl+Shift+M). Khoảng trống: xem mục 5 |
| 7 | Responsive/density | 4 | 4 | 4 | 3 viewport đều không tràn ngang vùng nội dung (assert trong `shots.spec.ts`); sidebar 208 → rail 48 (<1100) → Drawer (≤768); stat row 6 → 3×2; Filter gom vào popover; terminal tối đa 3/2/1 pane. Density compact/comfortable đổi live |
| 8 | Performance cảm nhận | 4 | 4 | 4 | Route lazy; xterm (~511KB) chỉ nạp khi mở terminal và chỉ dựng bottom panel từ lần mở đầu; Sparkline SVG thuần; skeleton 450ms mô phỏng; không layout shift ở skeleton card/bảng. Chưa thử tải lớn (xem mục 5) |

**Gate: PASS (prototype).** Không có tiêu chí <4 ⇒ không trả lại task.

## 3. Lỗi UX tìm thấy bằng chạy luồng thật & đã sửa trong UX-1 (không thể thấy chỉ bằng đọc code)
1. Ô tìm đồng bộ URL **rớt ký tự khi gõ nhanh** (router cập nhật trễ → URL cũ đè ô nhập) → state cục bộ + debounce 200ms + không cho URL cũ đè khi ô đang focus.
2. Bật/tắt favorite bằng bàn phím làm card đổi nhóm (remount) → **mất focus** → trả focus về card.
3. `Ctrl+Shift+M` (thoát terminal) focus nhầm `#main-content` thay vì thanh công cụ do selector gộp → ưu tiên `[data-focus-anchor]`.
4. “Đã kết nối lại” không hiện sau “Thử lại ngay” (qua trạng thái `connecting`) → theo dõi “đã từng mất kết nối”.
5. Palette chớp “Không có kết quả” trước skeleton khi provider async đang debounce.
6. Aria: `aria-label` lệch văn bản hiển thị (WCAG 2.5.3) ở nút workspace, ô tìm, badge sidebar, stat link, status bar; antd `Badge` số (ScrollNumber) chèn chữ số ẩn → dùng chấm/ pill tự dựng + sr-only; Tabs `editable-card` của antd 6 đặt `<button>` trong `tablist` (axe critical `aria-required-children`) → dùng Tabs `card` + “Đóng tab” ở menu và nút đóng pane; `aria-hidden-focus` của `ant-table-measure-row` → bỏ `scroll.x`; placeholder dùng quaternary (3.76:1) → tertiary; chữ `detail` của StatusTag bị `opacity` làm tụt contrast; Overview stale làm mờ cả trang (tụt AA) → chỉ làm mờ biểu đồ; Gallery thiếu `role=list` quanh `listitem`, bảng rộng tràn ngang ở 768 → vùng cuộn có focus.
7. Màn Terminals: DOM Tabs của antd 6 đổi (`ant-tabs-body-holder/body/content`) nên CSS fill chiều cao theo antd 5 làm pane chỉ cao một nửa → sửa selector.
8. Đóng pane/tab terminal đang chạy không hỏi → thêm ConfirmDialog (chỉ khi session `connected`).

## 4. Kiểm chứng điểm “chưa kiểm chứng” của UX-0
Xem `docs/design/05-design-tokens.md` §0b (đã ghi thay đổi): compact thuần cho `fontSize 10`/`controlHeight 24` ⇒ cần `dwpAlgorithm`; seed màu bị thuật toán dark đổi (`#4c9aff → #4486dc`) ⇒ gán lại; `cssVar: true` không hợp lệ ở antd 6; Splitter không có `splitBarDraggingSize`; `lineWidthFocus` mặc định 3.

## 5. Khoảng trống còn lại (không chặn gate prototype; phải đóng khi nối dữ liệu thật)
| # | Khoảng trống | Tiêu chí | Đề xuất / thời điểm |
|---|---|---|---|
| G1 | Sparkline chưa có bảng giá trị ẩn cho screen reader (chỉ `aria-label` giá trị hiện tại) | 6 | Thêm bảng sr-only khi có dữ liệu thật (Phase 2) |
| G2 | Nút bị disabled không focus được (antd) — lý do chỉ có ở `aria-label` + tooltip chuột | 6 | Cân nhắc `aria-disabled` + chặn click thay vì `disabled` ở UX-7 |
| G3 | 768px: card Projects vẫn 2 cột, chưa gom Build/Run/Stop thành 1 nút chính + menu như wireframe | 7 | Làm ở UX-7 (polish responsive) hoặc khi FE Projects nối API |
| G4 | List view dùng `Table` thường, **chưa virtualize**; chưa thử >1000 project / 1M dòng output | 8 | Virtual Table + OutputViewer ở Phase 2–3, đo P2 |
| G5 | Sparkline là SVG, **không dùng ECharts** như `06` (ECharts để dành cho biểu đồ phân tích) | 2 | Đã chủ ý; ghi nhận lệch spec |
| G6 | Terminal dùng shell **giả** trong trình duyệt; chưa kiểm WebGL addon/IME/paste lớn/PTY resize thật; `screenReaderMode` có store (`dwp.ui.terminal`) nhưng chưa có UI ở Settings › Terminal | 6,8 | Phase 3 (PTY thật) |
| G7 | Phím `Ctrl+\` (split) của wireframe trùng SIGQUIT của shell → đổi `Ctrl+Shift+\`; `Alt+←→↑↓` chuyển pane cũng đụng readline → chưa gán; `Ctrl+Tab` bị trình duyệt giữ | 3 | Chốt lại bộ phím terminal ở UX-7 (có thể `Ctrl+Shift+` + số) |
| G8 | Tabs `card` thay `editable-card` (xem §3.6) nên đóng tab qua menu “⋯” hoặc nút đóng pane | 3 | Nếu cần nút ✕ ngay trên tab: tự dựng tablist (đã nằm trong DS) khi antd sửa markup |
| G9 | Bundle: chunk `design-system` ~550KB (antd) + xterm ~511KB lazy | 8 | Tối ưu import/manualChunks ở UX-7; chấp nhận được cho app local |
| G10 | Không tiêu chí nào được kiểm với screen reader thật (NVDA/VoiceOver) — chỉ axe + kiểm tra cấu trúc ARIA | 6 | UX-7 (a11y audit) |
