# Báo cáo UX tổng — Phase 10: thiết kế lại bố cục (LR-0..LR-7, T081–T090) (2026-12-05)

Cổng QA T090 (WP LR-7). Nguồn: `docs/design/10-layout-redesign.md` §G (AC-1..AC-13), `docs/STATUS.md` (mục Phase 10), spec Playwright trong `apps/web/e2e/`. Số đo lấy từ lượt chạy ngày 2026-12-05 trên Ubuntu (Chrome thật, `workers: 1`, máy tải 3–8), API mock (`LayoutApi`, `layout-support.ts`) trừ khi ghi khác. Không có người dùng thật, không chạy screen reader, không chạy Windows (xem mục "Việc thủ công").

**Kết luận:** AC-1, 2, 4, 5, 6, 7, 8, 9 (phần tự động), 10, 11, 13 **đạt**; AC-3 **đạt một phần** (số đo tuyệt đối đạt, chỉ tiêu "+70px so baseline LR-0" không đo được); AC-12 **đạt một phần** (token đạt; còn 64 chỗ dùng class khung cũ và 2 nơi dùng `Tabs` của antd). Cổng tìm ra và đã sửa 3 lỗi thật (mục 3). Việc người cần kiểm tay: mục 5.

## 1. Kết quả từng AC

"Spec sở hữu" = nơi có test; `layout.spec.ts` (mới, T090) chỉ thêm các trạng thái chưa spec nào đo, không viết trùng.

| AC | Kết quả | Số đo (1280×720 trừ khi ghi khác) | Spec sở hữu |
|---|---|---|---|
| AC-1 không cuộn trang | **Đạt** | `scrollHeight` = `innerHeight`, `scrollWidth` ≤ `innerWidth` ở **13/13 route × {1280×720, 1024×768, 768×1024, 390×844}** với Bảng dưới đóng/mở mặc định (`layout-shell`) và thêm: kéo hết cỡ (1280, 1024), tối đa hóa, Focus, Drawer 70dvh (768, 390) (`layout`). Không có cặp vùng cuộn dọc lồng nhau ở 13 route. | `layout-shell.spec.ts`, `layout.spec.ts` |
| AC-2 thân trang & Bảng dưới | **Đạt (sau sửa)** | Mặc định: thân **423px** (≥400; ≥360 khi Tray mở), Bảng dưới đáy y=696. Hết cỡ: thân **320px** (Tray đóng) / **321px** (Tray mở, Bảng dưới 262px) — chỉ tiêu ≥300; 1024×768: thân 320, Bảng dưới 348. **Trước sửa**: Tray mở + hết cỡ chỉ còn **283px** (<`PAGE_MIN` 320). | `bottom-panel.spec.ts`, `layout-shell.spec.ts`, `layout.spec.ts` |
| AC-3 danh sách 1.000 mục | **Đạt một phần** | 100 mục/trang, bảng ảo hóa: **13 `tr`** trong DOM (≤70), phân trang ở y=696 (cao 34px) không cuộn; bảng 50 dòng: 50 `tr` (≤110). Vùng danh sách Tray mở 549px → đóng **587px** (+38px). **Không đo được** "≥+70px so baseline LR-0": `baseline.json` không ghi vùng danh sách (chỉ ghi vùng nội dung 1.549px khi trang còn kéo dài). | `list-views.spec.ts`, `executions.spec.ts`, `processes-ports.spec.ts`, `workflows-list.spec.ts` |
| AC-4 tầng trường | **Đạt** | `[data-field]` theo cỡ đúng tập mong đợi ở Projects (lưới/danh sách: nhỏ ≤4 trường, số trường tăng đơn điệu), nội dung trường đổi theo cỡ; bảng không tràn ngang. Executions, Processes, Ports, Workspaces, Notifications, Workflows có test riêng. | `list-views.spec.ts` và spec từng màn |
| AC-5 cột | **Đạt** | Ẩn cột + đổi thứ tự bằng bàn phím → reload giữ (`dwp.list.<key>.cols.v1`), "Đặt lại" xóa khóa. | `list-views.spec.ts` |
| AC-6 Git 10.000 commit | **Đạt** | **29** hàng History trong DOM (≤60), nạp trang khi cuộn, commit → file → diff ~98ms (≤500ms), không cuộn trang. | `repos-heavy.spec.ts` |
| AC-7 Changes 3.000 file / diff 20.000 dòng | **Đạt** | Hàng file trong DOM **28** (≤60), dòng diff **39** (≤120); thân diff **554px** (Bảng dưới đóng, ≥540), **357px** (Bảng dưới mở, ≥320), **654px** ở Focus (≥640, `repos-lr5c`); thu pane Files: diff **750 → 1.072px** (≥900). | `repos-heavy.spec.ts`, `repos-lr5c.spec.ts` |
| AC-8 Terminal | **Đạt** | `.dwp-terminal-host` **562px** (≥560, không Bảng dưới), **365px** (≥360, Bảng dưới mặc định), **662px** (≥660, Focus); không `min-height`/`clamp`. Ngân sách chặt (dư 2–5px). | `terminals-layout.spec.ts` |
| AC-9 Focus/Fullscreen | **Đạt (tự động)** | Ở **13/13 route**: Focus ẩn sidebar/topbar/statusbar/Bảng dưới, vùng chính = **100%** cửa sổ (≥98%), không cuộn trang, axe sạch (sáng), thoát bằng pill; Esc/chord/xterm/lưu theo màn/`requestFullscreen` (spy)/`fullscreenchange` có test riêng. **Chưa kiểm tay** Ctrl+Shift+F/Enter/S trên trình duyệt thật và Fullscreen API thật. | `focus-mode.spec.ts`, `layout.spec.ts` |
| AC-10 Git responsive | **Đạt** | 1280: 3 pane; 1024: 2 pane; 768: 1 pane + nút Quay lại. | `repos-heavy.spec.ts` |
| AC-11 i18n | **Đạt** | `html[lang]` vi↔en đồng bộ giữa tab; phân trang antd "/ trang · Đến trang" ↔ "/ page · Go to page"; `Intl` đổi theo ngôn ngữ; en không còn chữ Việt ở 18 route + Repositories + dialog/drawer; ratchet **0** (`check-i18n`), ESLint `error` toàn web. | `i18n.spec.ts`, `layout.spec.ts` |
| AC-12 token & khung | **Đạt một phần** | `layout-tokens.test.ts`: raw px ≤ 7 dòng (đạt), layout mới 0; class `dwp-project-panel`/`dwp-exec-panel` về **1 định nghĩa CSS** (`layout.css`) nhưng còn **64 chỗ dùng** trong mã màn hình (chưa chuyển sang `Panel`); kiểu tab: `TabStrip` + **2 file** còn dùng `Tabs` antd (`EnvironmentsScreen`, `AdvancedHarness`). | `layout-tokens.test.ts`, `layout.spec.ts` (đếm) |
| AC-13 a11y | **Đạt** | axe WCAG A/AA: 0 critical/serious ở 13 route khi Bảng dưới hết cỡ (tối) và khi Focus (sáng) (`layout`), cộng ma trận dark/light × 4 cỡ của từng spec (`bottom-panel`, `list-views`, `repos-heavy`, `terminals-layout`, `focus-mode`). Bàn phím: TabStrip roving, danh sách ảo `aria-rowindex`, ColumnManager, Splitter/tay nắm Bảng dưới. **Chưa kiểm screen reader.** | nhiều spec |

## 2. Cổng đã chạy

| Cổng | Kết quả |
|---|---|
| `npm run typecheck` (6 workspace) | xanh |
| `npm run lint` (eslint + `check-i18n`) | xanh, i18n 0/0 |
| `prettier --check` | mã nguồn xanh sau khi sửa `packages/modules/src/workspaces/service.ts` (1 dòng); còn báo cáo định dạng ở **77 file `.md`/`.specify`/`.json` có sẵn** (tài liệu chưa từng chạy prettier), không thuộc Phase 10 |
| `vitest run` toàn repo | **146 file / 2.295 test xanh** (gồm `layout-tokens` ratchet và `changes-model`) |
| Playwright (cấu hình chuẩn, Chrome thật, `workers: 1`, chạy theo 6 nhóm) | xem mục 4 |

## 3. Lỗi thật tìm ra khi viết cổng QA (đã sửa, có test)

1. **AC-2 — Tray mở làm thân trang < 320px.** Kéo Bảng dưới hết cỡ khi hàng công cụ (37px) đang mở: thân 283px. Sửa ở chủ sở hữu: `Page` báo chiều cao Tray đang mở (`onTrayReserveChange`), `AppShell` → `usePanelGeometry(…, reservedHeight)` → `panelBounds(…, reservedHeight)` trừ vào cỡ tối đa. Unit `panel-model.test.ts`, `layout-components.test.tsx`; e2e `layout.spec.ts › AC-2` (thân 321px, đóng Tray thì Bảng dưới được cao thêm đúng 37px, mở lại thì kéo về).
2. **PageBar hẹp mất tiêu đề.** Ở 390px (Projects, Ports, Processes) h1 rộng **0px** — nút Công cụ/Clone/Import/công tắc chiếm hết thanh 36px; ở 768px Processes/Notifications bị cắt "…". Sửa `layout.css`: dưới 800px (container của trang) nút chữ trong `actions` chỉ hiện icon và công tắc có nhãn chỉ hiện công tắc; chữ vẫn nằm trong DOM (visually hidden) nên tên truy cập và test không đổi. Test: `layout.spec.ts` khẳng định mọi route ở 768/390 tiêu đề rộng >0 và không bị cắt (rộng 35–141px).
3. **`ListRegion` chỉ có chữ không vào được bằng bàn phím** (axe `scrollable-region-focusable`, Executions rỗng khi thân trang hẹp). Sửa: `ListRegion` dùng `useScrollFocusable` (tab stop khi không có control). Unit `layout-components.test.tsx › ListRegion`.

Test cũ lỗi thời/quá hạn được chỉnh (không đổi mã): `layout-shell.spec.ts` skip link dùng `/environments` thay `/ports` (Ports là workbench từ LR-4d); `list-views.spec.ts` "Bỏ lọc" mở lại hộp lọc trước khi kiểm (hộp đóng sau khi bấm); `repos.spec.ts` test `?tab=` cũ nạp 4 trang nên đặt timeout 120s.

## 4. Kết quả Playwright đầy đủ

Chạy cấu hình chuẩn (`playwright.config.ts`, Chrome thật, `workers: 1`) theo 6 nhóm trên máy chậm (cổng 7886/5266). Tổng cộng **584 test xanh (6 nhóm)** sau khi xử lý các lỗi dưới đây; không còn test đỏ.

| Nhóm | Spec | Kết quả lần quét đầu | Sau xử lý |
|---|---|---|---|
| g1 | `layout`, `layout-shell`, `bottom-panel`, `focus-mode`, `foundation`, `terminals-layout` | 140 đạt / 1 đỏ | xanh |
| g2 | `list-views`, `projects`, `repos`, `repos-heavy`, `repos-lr5c`, `i18n` | 3 đỏ | xanh |
| g3 | `executions`, `environments-git`, `git-advanced`, `processes-ports` | 5 đỏ | xanh |
| g4 | `workspaces-workflows`, `monitoring-files-backup`, `terminals`, `workflows-list` | 117 đạt / 4 đỏ | xanh |
| g5 | 5 spec `*-real` (executions, environments-git, processes-ports, projects-clone, repos-git) | 29 đạt / 1 đỏ | xanh |
| g6 | `monitoring-files-backup-real`, `terminals-real`, `workspaces-workflows-real`, `performance` | 32 đạt / 1 đỏ | xanh |

Phân loại lỗi:

- **Lỗi thật (đã sửa, thuộc Phase 10 / i18n LR-I1a):**
  1. `terminals.spec` ×3 (lỗi mở terminal/giới hạn phiên/profile secret): `NewTerminalModal` và `ProfilesDrawer` gọi `errorText(error)` với `TerminalErrorInfo` (không phải `Error`) nên hiện "Không rõ nguyên nhân" thay vì câu đã dịch. Sửa: hiện `error.message`.
  2. `workspaces-workflows-real` (editor chạy A→(B,C)→D): trang run bị kẹt node C "Đang chạy" dù server đã `succeeded` — sự kiện node có thể rơi mất khi đăng ký realtime đang khởi động và run kết thúc trong ~1s thì ngừng polling. Sửa: sự kiện run kết thúc → `invalidateQueries` lấy trạng thái cuối. Trước sửa ~3/5 lần đỏ, sau sửa 5/5 xanh.
  3. `projects-clone-real` (Projects 12 bản ghi): locator `getByRole('button', {name:'Hiển thị'})` trùng nút mới "Đặt lại hiển thị" (strict mode) → dùng `displayButton` (exact); `terminals.spec` mobile cũng đặt `exact`.
- **Test cũ lỗi thời/quá hạn (đã chỉnh, mục 3):** `layout-shell` skip link, `list-views` "Bỏ lọc", `repos` `?tab=`, `monitoring-files-backup` notifications AC-4 (`test.setTimeout(120_000)`; 30s không đủ trên máy tải nặng, đã kiểm không do `ListRegion`).
- **Flaky khi máy tải (đạt khi chạy lại riêng):** `repos.spec` git init ở hàng, 4 test `environments-git` và `executions` AC-4 (g3/g2 chạy chồng lên lần chạy thứ hai làm hỏng thư mục `test-results` dùng chung; chạy lại với `--output` riêng thì xanh).

## 5. Việc thủ công — cần người kiểm

Môi trường không có Windows, Firefox, Edge, screen reader hay Fullscreen thật (headless có thể từ chối). Cần bấm tay, ghi kết quả vào mục này hoặc `usability-results.md`:

1. **Phím tắt trên trình duyệt thật** (Chrome, Edge, Firefox; Windows và Ubuntu): `Ctrl+Shift+F` (Focus) và `Ctrl+Shift+Enter` (Fullscreen) không bị trình duyệt/hệ điều hành giữ; `Ctrl+Shift+S` (tìm trong terminal) không bị trình duyệt giữ (Firefox dùng nó cho Screenshot); `Ctrl+Shift+L` (Tray), `Ctrl+\`` và `Ctrl+Shift+\`` (Bảng dưới), `Ctrl+K`. Nếu trùng: đổi sang `Ctrl+Alt+F`/`Ctrl+Alt+Enter` (đã ghi trong STATUS).
2. **Fullscreen API thật**: vào bằng nút/chord, Esc của trình duyệt đồng bộ lại UI (pill biến mất), modal/dropdown antd vẫn hiện trong chế độ toàn màn hình, từ chối → rơi về Focus + thông báo.
3. **Windows**: toàn bộ mục trên, ConPTY trong Terminals (Focus, `Ctrl+Shift+F/S` trong xterm), đường dẫn repo Windows, `100dvh`/scrollbar token trên Edge.
4. **Screen reader** (NVDA/VoiceOver/Orca): tiêu đề h1 còn khi Focus (PageBar visually hidden), nút chỉ-icon dưới 800px đọc đúng tên (chữ visually hidden), danh sách ảo hóa `aria-rowindex`, tab Git.
5. **Thiết bị cảm ứng thật** ở 390px: tay nắm Bảng dưới (Drawer), cuộn TabStrip 6 tab Repository ("Advanced" bị cắt mép phải, cuộn ngang trong dải tab).
6. **T071** (SC-010, người dùng thật 3–5 người): chưa có dữ liệu; kế hoạch ở `usability-test-plan.md`.

## 6. Nợ / việc còn lại (không chặn đóng T090)

- AC-12: chuyển 64 chỗ `dwp-project-panel`/`dwp-exec-panel` sang `<Panel>` rồi xóa class cũ; thay 2 `Tabs` antd bằng `TabStrip`.
- `ListToolbar` (cũ) **chưa gỡ**: còn `RepositoriesScreen` (danh sách repo) và demo `/_ds` dùng; gỡ sau khi chuyển danh sách repo sang `ListTools`.
- AC-3: ghi thêm vùng danh sách vào `baseline.json` nếu muốn đo "+70px" chính xác (cần chạy lại ở commit LR-0).
- Chụp ảnh các thư mục cũ (`bottom-panel`, `list-views`, `projects`, `repos`, `executions`, `processes-ports`, `workspaces-workflows`, `monitoring-files-backup`) theo C1 cũ **không** làm lại từng thư mục; bộ ảnh Phase 10 dưới đây thay thế cho các màn chính (ảnh cũ vẫn là bản trước Phase 10).
- Dải tab Repository ở 390px bị cắt mép phải (cuộn ngang được).
- Bảng dưới tối đa hóa khi tab rỗng để trống vùng dưới thẻ trạng thái rỗng (đúng thiết kế, chỉ là nhiều khoảng trắng).

## 7. Ảnh bằng chứng (14 ảnh, 0,6 MB, `docs/ux-reviews/assets/phase10/`)

Chụp bằng `UX_EVIDENCE_DIR=docs/ux-reviews/assets/phase10 npx playwright test e2e/layout.spec.ts -g evidence` (API mock, Bảng dưới mở mặc định ở 1280, đóng ở 390). Tên: `<màn>-<theme>-<ngôn ngữ>-<rộng>.jpg`.

| Ảnh | Cho thấy |
|---|---|
| `overview-dark-vi-1280`, `overview-light-en-390` | Overview, tiêu đề một lần ở PageBar, không cuộn trang |
| `projects-dark-vi-1280`, `projects-light-en-1280` | ListView v2: một hàng công cụ, bảng một vùng cuộn, phân trang cố định đáy, Bảng dưới 197px; vi/en |
| `projects-panel-max-dark-vi-1280` | Bảng dưới tối đa hóa (trang ẩn bằng CSS) |
| `projects-dark-vi-390` | PageBar 390px: tiêu đề còn, nút chỉ icon (sau sửa lỗi 2) |
| `executions-dark-vi-1280` | Executions trên khung ListView |
| `terminals-dark-vi-1280`, `terminals-light-en-1280`, `terminals-dark-vi-390` | TermBar một hàng, host lấp đầy (365px cùng Bảng dưới), chân trang pane |
| `terminals-focus-dark-vi-1280` | Focus: ẩn sidebar/topbar/status/Bảng dưới, pill thoát |
| `repository-dark-vi-1280`, `repository-light-en-1280`, `repository-light-en-390` | Workbench Git: RepoBar trong PageBar, 6 tab, Changes 2 pane + diff, commit dock; 390px một pane |
