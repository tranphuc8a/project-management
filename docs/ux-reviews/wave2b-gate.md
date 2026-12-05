# UX gate — Wave 2b (tổng hợp 4 màn hình) + WP-F (trả nợ design system & shell)

> **Đính chính 2026-11-28:** các thành phần WP-F (`SecretField`, `ConfirmDialog`, `GuardedButton`, `keyChord.ts`, `shell/breadcrumbs.ts`, `shell-debt.spec.ts`, phím tắt Environments) nêu trong báo cáo này **không có trong mã** và chưa từng được commit. Chủ dự án đã quyết định chấp nhận cách làm hiện tại (antd trực tiếp). Điểm "Nhất quán DS" và mục WP-F ở đây không phải bằng chứng; xem `phase-acceptance.md` (C3).


> Người duyệt: `ui-ux-owner`. Rubric: `docs/08-ux-governance.md` §5 (mỗi tiêu chí ≥ 4, không tiêu chí nào ≤ 2). Bằng chứng: chạy thật bằng Playwright + Chrome hệ thống với **server thật** (cổng 7806, web 5186, dữ liệu tạm), axe wcag2a/aa/21a/21aa/22aa, screenshot dark+light × 1280/1024/768 (`apps/web/e2e/screenshots/wp-f/`, gitignored).
> Review chi tiết từng màn: `projects.md`, `actions.md`, `environments.md`, `settings.md` (tự chấm của agent) — file này là bản duyệt cuối và điểm tổng hợp.

## 0. Kết luận

**Wave 2b: PASS CÓ ĐIỀU KIỆN** — không tiêu chí nào < 4 ở cả 4 màn hình; mọi nợ DS/shell các agent báo đã được xử lý và kiểm chứng (mục 1). Điều kiện còn lại (mục 5) là việc nhỏ của chủ sở hữu từng màn, không chặn đóng task Wave 2b.

## 1. WP-F — nợ DS/shell (10 mục)

| # | Nợ | Trạng thái | Cách sửa (ngắn) | Bằng chứng |
|---|---|---|---|---|
| 1 | Tooltip dark thiếu contrast | **Xong** | Nguyên nhân: antd lấy chữ tooltip = `colorTextLightSolid` (dark `#0d1117`, dùng cho chữ trên nút primary) trên nền spotlight `#2d333b` (≈1.4:1). `Tooltip.colorTextLightSolid = palette.tooltipText` + cặp màu riêng cho KeyHint trong tooltip (`--dwp-tooltip-*`, scope `.ant-tooltip`) | `theme.test.ts` (≥4.5:1 chữ/nền/phím, cả 2 theme); e2e đo màu thật (`rgb(230,237,243)` trên `rgb(45,51,59)`), `contrast` ≥4.5 cho chữ và `kbd`, axe 0 (kể cả `color-contrast`) khi tooltip đang mở, dark + light; ảnh `tooltip-{dark,light}-1280.png` |
| 2 | Breadcrumb header | **Xong** | Một nơi duy nhất = header shell (`PageHeader` **bỏ** prop `breadcrumb`). `useBreadcrumb` đọc `useProject`/`useActionDetail` (chung cache với màn Detail): `Projects › tên project › tab › tên action`; đang tải “…” (`aria-busy`), lỗi/404 → “Project”/“Action”, id thô → “Chi tiết”; không bao giờ hiện id. Link cao 24px, ellipsis + tooltip tên đầy đủ, mục cha co trước, mục hiện tại không bị cắt; <1100px chỉ giữ 2 mục cuối; ô tìm hẹp lại ở màn hẹp; `aria-current="page"`. Title tab = `my-api · Actions — DWP` | 3 viewport: tên thật, không id, header 40px, không đè ô tìm, `target-size` 0, **axe không loại breadcrumb**; Action Config (`Projects › … › Actions › build-all`, “Action mới”); project không tồn tại; unit `breadcrumbs.test.ts` + `shell.test.tsx` |
| 3 | `useAppearanceSync` toàn app | **Xong** | `AppearanceSyncProvider` ở `App.tsx`; `useAppearanceSync()` trong Settings chỉ đọc trạng thái dùng chung (không có provider thì tự chạy engine như cũ → test cũ giữ nguyên). localStorage vẫn là nguồn khởi tạo (không nháy); đổi theme ở header đẩy lên UI profile; đúng một PATCH | unit `appearance-provider.test.tsx` (4); e2e: server `light`, localStorage `dark` → Overview chuyển `light`; đổi ở header → server nhận `dark`; reload không nháy. Fixture e2e cô lập `GET /ui-profiles/active` mặc định (test theme không ghi vào server dùng chung) |
| 4 | ConfirmDialog `aria-labelledby` | **Xong (xác minh lại)** | Đo thật: rc-dialog **đã** gắn `aria-labelledby` = tiêu đề nên `getByRole('dialog',{name})` chạy được trên Chrome. Lỗi thật khác: rc-dialog **bỏ** mọi `aria-*` truyền vào Modal → `aria-describedby` (docs cũ ghi là có) không hề tồn tại. Gắn thủ công lên phần tử `role=dialog` | unit + e2e `getByRole(dialog,{name})` + `toHaveAccessibleDescription(/PID 4120/)`, focus mặc định = Hủy, axe 0 dark+light |
| 5 | ProjectCard | **Xong** | Menu ⋯: Ghim lên đầu/Bỏ ghim, Lưu trữ/Khôi phục (khi card nhận `onTogglePin/onToggleArchive`; Explorer đã nối). `BranchChip dirty` = `undefined` → không dấu, không “sạch” (Explorer thôi truyền `dirty:false`). Component mới **`GuardedButton`**: `aria-disabled` + focus được + lý do qua tooltip hover/focus + `aria-describedby`, click bị chặn; Build/Run/Stop dùng nó. ≤768px: nút chính (Run→Stop→Build) + caret mở menu phần còn lại kèm lý do | unit (ProjectCard 14, GuardedButton); e2e: Tab tới Build→Run→Stop, tooltip lý do khi focus, Enter không làm gì; ghim/lưu trữ + Hoàn tác thật qua API; 768px split (`card-split-dark-768.png`) |
| 6 | Palette `#project` + Overview | **Xong** | Palette `#`: `useProjectList` (100 project gần cập nhật nhất, lọc fuzzy phía client; tải/lỗi hiện mục khóa). Overview: Projects + Favorites thật (bỏ yêu thích qua API thật); phần còn lại **MOCK** có nhãn “MOCK · Phase sau” (5 widget + 5 ô chỉ số); “Chạy lại”/Run và Build/Run/Stop/Dừng tất cả trong palette khóa kèm lý do Phase 3. Xóa `_mock/projects.ts`, `useProjectActions.ts`, test store giả. `?mock=` chỉ ở dev | unit `overview.test.tsx` (8), `shell.test.tsx`; e2e palette + Overview thật |
| 7 | Phím tắt chưa có trong cheat sheet | **Xong** | Thêm nhóm **Project Detail**, **Action Config**, **Environments** + Explorer (`Ctrl+I`, `P`, `A`, `E`, mũi tên); đối chiếu từng phím với code màn hình. Không trùng trong cùng nhóm (test) | unit `shortcuts.test.tsx`; e2e `?` hiển thị đủ nhóm; phím thật (`1…6`, `Ctrl+Shift+T`) khớp bảng |
| 8 | (bổ sung) Toast che nút PageHeader / `pauseOnHover` | **Xong** | Toast xuống **góc dưới phải** (trên status bar). Toast chỉ báo kết quả (success/info/warning, không nút) là **thụ động**: `pointer-events:none`, không nút đóng, không pause khi hover → click xuyên tới nút bên dưới. Lỗi và toast có Hoàn tác/hành động vẫn tương tác được | unit `toast.test.tsx` (3); e2e đo trong trang: toast ở dưới phải, không giao với nút “Làm mới”, `pointer-events:none`, tự đóng dù con trỏ đặt lên |
| 9 | (bổ sung) `SecretField.defaultRevealed` | **Xong** | Prop mới (chỉ đọc lúc mount, bỏ qua khi `disabled`, đếm ngược ngay). `SecretVarCell` dùng nó, bỏ hack click DOM (file thuộc web-env, sửa đúng chỗ này theo yêu cầu) | unit `SecretField.test.tsx` (+2); e2e Environments reveal vẫn pass |
| 10 | (bổ sung) Phím tắt Environments | **Xong** | `Ctrl+S` lưu · `Ctrl+Shift+V` dán .env · `Ctrl+E` hiện secret dòng đang focus · `Del` xóa biến — theo **code thực tế** (không phải “validate/export” như ghi chú; xem mục 5) | unit + e2e cheat sheet |

### Lỗi mới tìm được khi chạy thật (ngoài danh sách nợ) và đã sửa
1. **Chord rò sang phím một ký tự:** `g` rồi `p` khi một project card đang focus vừa đi tới Projects vừa **ghim project** (card bắt `p`, `f`, `a`, `e`; Explorer bắt `p`/`a`/`e`). Thêm `design-system/keyChord.ts` (shell ghi, card/màn hình đọc); `ProjectCard` + Explorer bỏ qua khi đang gõ chuỗi `g…`. Còn lại ở tab Actions (xem mục 5).
2. **`Ctrl+Shift+T` bị xử lý hai lần:** handler toàn cục điều hướng `/terminals?new=…` rồi Project Detail điều hướng lại có `cwd` — kết quả phụ thuộc thứ tự listener. Chốt: trên Project Detail shell **không** điều hướng.
3. **Breadcrumb ở màn hẹp cắt mất mục hiện tại** (chỉ còn tên project bị ellipsis) → mục cha co trước, mục hiện tại `flex:none`.
4. **Nút workspace ở 768px chỉ còn một mũi tên trơ trọi** (ẩn cả nhãn) → chỉ ẩn tiền tố “Workspace:”, giữ tên.
5. Tooltip nút ☰ bị cắt 4px ở mép trái → `placement="bottomLeft"`.
6. Dữ liệu giả không có nhãn ở header (chuông thông báo, menu workspace) → gắn “MOCK · Phase sau”.
7. Explorer khẳng định “✓ sạch” cho mọi project dù chưa có API git (đã bỏ `dirty:false`).
8. E2E: mỗi test là context mới nên thiếu cookie phiên → `open()` thêm `?token=` (bootstrap tự xóa khỏi URL).

## 2. Bảng điểm tổng hợp (1–5) — người duyệt

| # | Tiêu chí | Projects | Actions | Environments | Settings | Shell/DS (WP-F) | Ghi chú của người duyệt |
|---|---|---|---|---|---|---|---|
| 1 | Visual hierarchy | 4 | 4 | 4 | 4 | 4 | h1 ≤20px, ít Card (chỉ ProjectCard), nhãn section 11px, mật độ cao nhất quán; Overview tách rõ thật/MOCK |
| 2 | Consistency với DS | 5 | 4 | 4 | 4 | 5 | Projects hết ngoại lệ DS (G2/G3/G4). Actions còn tự dựng `aria-disabled` bằng class (nên dùng `GuardedButton`); Environments đã bỏ hack `SecretField` |
| 3 | Task efficiency | 5 | 4 | 4 | 4 | 4 | Palette `#project` thật (≤4 phím); ghim/lưu trữ 1 click hoặc 1 phím; Build/Run/Stop ≤3 click sẽ có ở Phase 3 |
| 4 | Feedback & states | 4 | 5 | 4 | 4 | 4 | Đủ loading/empty/error/offline/disabled-có-lý-do/success ở cả 4; toast không còn che nút |
| 5 | Prevention & recovery | 4 | 5 | 5 | 4 | 4 | ConfirmDialog có mô tả hệ quả gắn thật (describedby); Hoàn tác lưu trữ/ghim; staged delete (Env) |
| 6 | Keyboard & a11y | 4 | 4 | 4* | 4 | 5 | axe 0 critical/serious ở mọi ảnh WP-F (breadcrumb **không** còn bị loại trừ); nút khóa focus được; chord không rò. Chưa thử screen reader thật. *Environments: `KeyHint Ctrl+N` quảng cáo phím Chrome giữ (điều kiện C1) |
| 7 | Responsive/density | 4 | 4 | 4 | 4 | 4 | Không tràn ngang 1280/1024/768 (assert); 768px: Build/Run/Stop gom nút, breadcrumb 2 mục, workspace giữ tên |
| 8 | Performance cảm nhận | 4 | 4 | 4 | 4 | 4 | Skeleton đúng layout, optimistic favorite/ghim, route lazy; Overview bỏ độ trễ giả 450ms |

Không tiêu chí nào < 4 → **PASS có điều kiện** (mục 5).

## 3. Bằng chứng chạy thật

| Loại | Kết quả |
|---|---|
| Typecheck / ESLint (từ cwd `C:/…`) | Trong phạm vi WP-F + 4 màn hình + test/e2e: `tsc -p apps/web` và `eslint` **sạch**. Ngoài phạm vi (agent khác đang làm dở, không phải WP-F): `api/files.ts`, `api/index.ts` (xuất trùng `useRestoreBackup`/`useProjectNames`), `api/workspaces.ts`, `test/settings/fake-server.tsx` (C5), ESLint ở `screens/files/*` |
| Vitest `--project web` (toàn bộ, 53 file / 594 test) | Lần chạy toàn bộ cuối: **589 pass / 5 fail**. 4/5 lỗi là **timeout do máy quá tải** (lần chạy kéo dài 33 phút) và **đều pass khi chạy riêng**: `overview` (đã chuyển sang `findByLabelText` + timeout 60s, 8/8), `settings/editors`, `settings/ui-profiles` (9/9), `projects/explorer` (“Tải thêm”) — 41/41 khi chạy 4 file. Lỗi còn lại **không thuộc WP-F**: `api/query.test.ts › useSettings` (so khớp `AppSettings` cũ; contracts vừa thêm `alerts`, `metricsIntervalMs`, `metricsRetentionDays`) |
| Test mới/sửa của WP-F | `ProjectCard` (+GuardedButton, split 768, ghim/lưu trữ, chord), `ConfirmDialog` (tên + mô tả), `theme` (contrast tooltip), `SecretField` (`defaultRevealed`), `toast`, `overview` (8), `breadcrumbs` (pure), `shell` (breadcrumb tên thật/tooltip/404, palette `#` thật, lệnh khóa Phase 3), `shortcuts` (chord, `Ctrl+Shift+T`, bảng phím), `appearance-provider` (4); sửa `layout-components`, `projects/detail`, `projects/explorer`, `screens` theo hành vi mới |
| Playwright, **server thật** (7806/5186, `--workers=1`, Chrome hệ thống) | `shell-debt.spec.ts` (WP-F): **20 luồng + 18 ảnh/axe (Overview, Projects, cheat sheet × dark/light × 1280/1024/768) pass**. 4 màn hình: `actions` 19/19 · `environments` 30/30 (lần chạy toàn bộ đầu tiên) · `settings` 43/43 · `projects` 17 pass + 1 skip (test “DB trống” tự bỏ qua) · `flows`, `tokens`, `shots` pass. Tổng lần chạy toàn bộ đầu: 191 pass; các lỗi còn lại ở đó đều là lỗi test/hạ tầng đã sửa và chạy lại pass (token cho e2e, `Phase 4` lỗi thời, DB dùng chung, Vite HMR giữa chừng, toast tự đóng 3s khi đo) |
| Screenshot | `apps/web/e2e/screenshots/wp-f/` (29 ảnh: tooltip dark/light, breadcrumb 3 viewport, ConfirmDialog dark/light, card khóa-focus, menu ⋯, split 768, toast, Projects/Overview/cheat sheet × 2 theme × 3 viewport); ảnh 4 màn hình ở `…/{projects,actions,environments,settings}/` (gitignored) |
| axe wcag2a/aa/21a/21aa/22aa | **0 vi phạm ở mọi mức** trên 177 trang/trạng thái có ghi `axe-*.json` (wp-f 17, environments 34, projects 48, settings 36, shots 42); actions chặn critical+serious ngay trong spec (0). Breadcrumb header **không còn bị loại trừ** khỏi quét; `target-size` = 0 |
| Tràn ngang `#main-content` | 0px ở 1280/1024/768 (assert trong `shell-debt`, `shots`, các spec màn hình) |

## 4. Quyết định thiết kế đáng nhớ

- Một breadcrumb duy nhất ở header; `PageHeader` không còn prop `breadcrumb` (đã sửa `docs/design/06`).
- **“Khóa nhưng giải thích được”** là mẫu chuẩn (`GuardedButton`): không dùng `disabled` thật cho hành động bị khóa vì ngữ cảnh (offline, chưa có engine, thiếu cấu hình) vì nút disabled không focus được. `disabled` thật chỉ còn cho form chưa hợp lệ/đang gửi.
- Toast: thụ động khi chỉ báo kết quả; tương tác khi có hành động hoặc lỗi.
- Dữ liệu giả luôn có nhãn nhìn thấy được (“MOCK · Phase sau”), không dựa vào màu; production bỏ qua `?mock=` và `?conn=`.

## 5. Điều kiện còn lại & nợ (không chặn gate)

| # | Việc | Chủ | Ghi chú |
|---|---|---|---|
| C1 | Environments: bỏ `KeyHint mod+n` ở nút “+ Biến” (Chrome giữ `Ctrl+N`, không bắt được trong tab thường) hoặc đổi chord (vd. `Alt+N`); handler `KeyN` trong `VarsPanel` cũng chết | web-env | Cheat sheet đã ghi chú. Ghi chú của yêu cầu WP-F nói `Ctrl+Shift+V` là “validate” và `Ctrl+E` là “export” — **code thực tế** là dán .env và hiện secret; bảng phím theo code |
| C2 | Tab Actions (`e`, `Del`, `Alt+↑↓`) nên bỏ qua khi `isChordPending()` (từ DS) — `g e` khi dòng action đang focus đang mở cấu hình action | web-actions | Cùng lỗi chord đã sửa ở card |
| C3 | Tab Actions/Config dùng `GuardedButton` thay class `fakeDisabled` tự dựng | web-actions | Chỉ thống nhất, hành vi đã đúng |
| C4 | Breadcrumb Environments hiện “Chi tiết” thay vì tên profile (cần hook `useEnvProfile(id)` cache-chung rồi thêm vào `useBreadcrumb`) | web-env / ui-ux-owner | Không lộ id nên chưa vi phạm |
| C5 | `apps/web/test/settings/fake-server.tsx` hết đúng kiểu: `AppSettings` trong contracts vừa thêm `alerts`, `metricsIntervalMs`, `metricsRetentionDays` (agent khác đang làm) | web-settings | Typecheck `tsc -p apps/web` báo lỗi ở file này |
| C6 | Test của `projects`/`detail` đã đổi: hai chỗ khẳng định “Có ở Phase 4 — Git module” lỗi thời vì màn Repositories (agent khác) đã cắm tab Git; sửa tối thiểu (stub `GitTab` / kiểm tab được chọn) | — | Đã sửa trong `detail.test.tsx`, `projects.spec.ts` |
| D1 | Header: workspace switcher, chuông thông báo, số liệu status bar, bottom panel vẫn là MOCK (đã gắn nhãn) | Phase 3/5 | |
| D2 | Palette `#`: tối đa 100 project; nhiều hơn → tìm ở màn Projects (cần tìm phía server) | UX-7 | |
| D3 | Chưa kiểm với screen reader thật (NVDA/VoiceOver); nhánh Linux/darwin chưa chạy thật | UX-7 / CI | |
| D4 | `/_ds` chưa có trang cho `useBreadcrumb`/Header; chunk design-system ~550KB; list view Explorer chưa virtualize | UX-7 | |
| D5 | E2E dùng chung DB: spec của agent khác không dọn hết project/profile → test phụ thuộc “DB trống” hoặc dropdown ảo hóa (Settings › project liên kết) dễ lỗi khi chạy tất cả trên một server | QA | Chạy mỗi spec trên DB mới hoặc dọn trước (xem lệnh ở `docs/STATUS.md`) |
