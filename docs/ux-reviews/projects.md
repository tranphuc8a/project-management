# UX review — web-projects (FR-01): Project Explorer · Import · Project Detail

> Phạm vi: `apps/web/src/screens/projects/**`, `apps/web/src/api/projects.ts`. Dữ liệu **thật** qua REST (không mock). Người chấm: chính agent web-projects (tự chấm theo `docs/08-ux-governance.md` §5); UX gate cuối wave do `ui-ux-owner` duyệt.
> Kết luận tự chấm: **không tiêu chí nào < 4** → đề nghị PASS, kèm các khoảng trống ở mục 5 (chủ yếu do DS/shell, ngoài vùng sở hữu).

## 1. Bằng chứng

| Loại | Kết quả |
|---|---|
| Vitest `--project web` (`apps/web/test/projects/**`) | **61/61 pass** (5 file: explorer 17 · import 9 · form 10 · detail 15 · view/helpers 10); cùng `screens`, `shell`, `token-compliance`: 95/95 — `fetch` giả có trạng thái (list/cursor/filter, favorite/pin/archive, detect/import, browse, modules, delete cần `confirm`) |
| Playwright với **server thật** + Chrome hệ thống (`apps/web/e2e/projects.spec.ts`) | **18/18 pass** (11,0 phút, `--workers=1`; 12 luồng nghiệp vụ + 6 lượt ma trận ảnh/axe), chạy với server khởi động đúng lệnh brief (`DWP_DEV_UI_PORTS=5181`) trên DB trống — fixture: thư mục tạm có `package.json`/`pom.xml` + `git init` thật (có commit, remote) |
| Screenshot dark + light × 1280/1024/768 | 8 màn × 2 theme × 3 viewport = **48 ảnh** + 6 ảnh trạng thái (rỗng/lỗi/offline/import/xóa/phân trang) tại `apps/web/e2e/screenshots/projects/` (không commit) |
| axe-core (wcag2a/2aa/21a/21aa/22aa) | **0 vi phạm trong vùng của màn hình** trên 48 trang. 12 lần `target-size` (serious) đều từ **breadcrumb header của shell** (`_crumbs_`, vùng ui-ux-owner) ở Project Detail — được ghi trong `axe-*.json` nhưng loại khỏi phép chặn (xem G1) |
| Typecheck / ESLint / token-compliance | `tsc` không lỗi trong vùng của tôi · ESLint sạch · `token-compliance.test.ts` pass (không hex/rgb, px theo lưới) |

Luồng thật đã chạy bằng Playwright (không chỉ render): Ctrl+I → bộ duyệt thư mục (nhập tay thư mục cha → lọc → chọn → “Chọn thư mục này”) → review → bỏ tick Test → đổi tên → Import → `/projects/:id/actions` (kiểm DB: `repoPath`, branch `main`, remote, action đã/không tạo); monorepo (Maven + module Node, branch `develop`); import lại cùng thư mục → cảnh báo, chỉ bổ sung, 1 project duy nhất; validate inline (đường dẫn tương đối, thư mục không tồn tại, thư mục không nhận ra stack); form tạo (validate, CONFLICT thư mục trùng, bộ duyệt trong form); phân trang cursor 24 → 30; tìm kiếm gõ nhanh không rớt ký tự + URL; lọc type; sắp xếp; nhóm; favorite chuột + ghim phím `P` + lưu trữ phím `A` + Hoàn tác, bền sau reload; list view + lưu trữ hàng loạt; lỗi API (chặn request) → Thử lại; offline; Detail: tab/registry, phím `3`, deep-link, tab sai → actions, 404; sửa Settings (Ctrl+S) bền sau reload; modules CRUD (chặn `../`); xóa project (typed-confirm) → DB mất project, **thư mục trên đĩa còn nguyên**.

## 2. Bảng điểm (1–5)

| # | Tiêu chí | Explorer | Import | Detail | Ghi chú chính |
|---|---|---|---|---|---|
| 1 | Visual hierarchy | 4 | 4 | 4 | h1 20px duy nhất; nhãn section 11px; card tên 14/600; Import: Steps → trường → bảng tóm tắt → bảng module/action; Detail: header sticky (tên · trạng thái · Build/Run/Stop · Terminal · ⋯) → hàng thông tin (đường dẫn mono, branch, port khai báo, tag) → Tabs |
| 2 | Consistency với DS | 4 | 5 | 4 | Chỉ antd 6 + component DS (`ProjectCard`, `FilterBar`, `PageHeader`, `ConfirmDialog`, `EmptyState`, `ErrorState`, skeleton, `StatusTag`, `KeyHint`); không CSS màu/px cứng. −1 ở Explorer/Detail vì DS thiếu mục Ghim/Lưu trữ trong menu card và `BranchChip` luôn hiện “✓ sạch” (G2) |
| 3 | Task efficiency | 5 | 4 | 4 | Import từ nút/Ctrl+I: dán đường dẫn + Enter → Import = 3 thao tác tới Project Detail (≤3). Favorite 1 click/`F`, ghim `P`, lưu trữ `A`, sửa `E`, mở `Enter`; tìm `/`. Duyệt thư mục khi không biết đường dẫn: 2–4 click |
| 4 | Feedback & states | 4 | 5 | 4 | Có đủ: skeleton đúng layout (card/bảng/form), rỗng (CTA Import/Tạo), không khớp (Xóa bộ lọc), lỗi (mã lỗi + Thử lại, lỗi riêng cho mục đã ghim), offline (khóa ghi kèm lý do), disabled (Build/Run/Stop kèm “Có ở Phase 3 — engine thực thi”), success (toast), path biến mất/chưa gắn thư mục (Alert), “Đang phát hiện…” |
| 5 | Prevention & recovery | 4 | 5 | 4 | Xóa: ConfirmDialog nêu hệ quả, “không xóa file trên đĩa”, **gõ tên project**, luôn gửi `confirm:true`; Hoàn tác cho lưu trữ (Explorer/hàng loạt/Detail) và cho Import (xóa project vừa tạo); cảnh báo trùng thư mục, action đã có bị khóa, rủi ro (clean/stop/other/custom) không tick sẵn; validate inline zod (contracts) + lỗi server theo trường (`details.issues`, CONFLICT). Xóa project không hoàn tác được (server xóa thật) — đã nói rõ trong dialog |
| 6 | Keyboard & a11y | 4 | 4 | 4 | axe 0 trong vùng màn hình; roving tabindex lưới; `aria-pressed`/`aria-current`/`aria-invalid` + `aria-describedby` lỗi; label liên kết (form có `name` để id không trùng); breadcrumb thư mục là `nav`. Khoảng trống: nút disabled không focus được (G3), chưa thử screen reader thật |
| 7 | Responsive/density | 4 | 4 | 4 | Không tràn ngang ở 1280/1024/768 (assert); FilterBar gom `Bộ lọc` ≤1100px; cột bảng ẩn dần (`responsive`); form 2 → 1 cột ≤800px; drawer 720px vẫn vừa ở 768px. 768px chưa gom Build/Run/Stop thành 1 nút (G4) |
| 8 | Performance cảm nhận | 4 | 4 | 4 | Skeleton, optimistic favorite/ghim (rollback khi lỗi), debounce tìm 250ms, “Tải thêm” theo cursor (24/trang), tab Detail nạp lazy, route lazy. List view chưa virtualize (G5) |

## 3. Lỗi tìm thấy khi chạy luồng thật (và đã sửa)

1. **Trùng `id` giữa hai form** (Settings + Modal module cùng có trường `name`): label trỏ nhầm input (“non-labellable”) → đặt `name` cho từng Form (`project-form`, `module-form`).
2. Lỗi tải **mục đã ghim** (query riêng) làm project ghim biến mất âm thầm → thêm ErrorState compact + Thử lại, và nút Thử lại của lỗi chính làm mới cả hai query.
3. Toast “Đã lưu” dùng tên cũ sau khi đổi tên → dùng tên từ phản hồi server.
4. `searchParams` bị đóng băng trong timer debounce/listener → có thể làm rơi bộ lọc vừa đổi → dùng ref tới `setParam` mới nhất.
5. Chữ phụ trong bảng action của Import dùng màu tertiary trên nền hàng được chọn (tint) → axe `color-contrast` serious → dùng secondary.
6. Hộp thoại có thể lỗi hiển thị `requiredMark="optional"` của antd khiến tên truy cập của label bị nhiễu → dùng dấu `*` mặc định.
7. Lọc không đủ chỗ: FilterBar tràn xuống dòng 2 ở 1280 → thu hẹp độ rộng Select.

## 4. Quyết định thiết kế đáng nhớ

- **Không giả lập chạy**: Build/Run/Stop có mặt, `disabled`, tooltip/aria “Có ở Phase 3 — engine thực thi”; trạng thái card luôn “Đã dừng” (DWP chưa chạy gì). Port hiển thị là **port khai báo** (chữ thường, không dùng `PortChip` vì nó khẳng định “đang lắng nghe”).
- Pinned lấy bằng truy vấn riêng (`pinned=true`) nên luôn đủ, không phụ thuộc số trang đã tải; “Tải thêm” chỉ tác động danh sách chính.
- Trạng thái lọc nằm trên URL (`q,type,tag,status,fav,sort,group,view`) và Import/Tạo mở bằng `?import=1` / `?create=1` (palette/shortcut mở được trực tiếp).
- Registry tab Detail (`detail-tabs.tsx`): mỗi tab một dòng độc lập; `actions`/`env` đã được agent khác thay dòng của họ; test của tôi stub hai tab đó để chỉ kiểm khung.
- Đường dẫn thư mục biến mất được phát hiện bằng `GET /fs/browse?path=<repoPath>` (404 → Alert “Thư mục không còn tồn tại”).

## 5. Khoảng trống / đề xuất (không chặn gate)

| # | Khoảng trống | Tiêu chí | Đề xuất |
|---|---|---|---|
| G1 | Breadcrumb **header shell** ở Project Detail hiển thị **id thô** (`Projects / 01M7YR… / actions`), tràn/cắt chữ ở 1280 và vi phạm axe `target-size` (serious) | 1, 6 | ui-ux-owner: dùng tên project (đọc cache `projects/detail/:id`) và tăng vùng bấm. Màn Detail đã có breadcrumb riêng đúng tên nên hai breadcrumb đang trùng |
| G2 | `ProjectCard`: menu thiếu Ghim/Lưu trữ (đang dùng phím `P`/`A` + menu hàng ở list view); `BranchChip` không có trạng thái “chưa biết” nên card hiện “✓ sạch” dù chưa có API git (Phase 4) | 2 | DS: thêm mục menu `pin`/`archive`; `BranchChip` cho phép `dirty` = `undefined` → ẩn dấu ✓ |
| G3 | Nút `disabled` (Build/Run/Stop của `ProjectActions`) không focus được → lý do chỉ có tooltip chuột + `aria-label` | 6 | DS: `aria-disabled` + chặn click như tab Actions của web-actions |
| G4 | 768px: chưa gom Build/Run/Stop thành 1 nút chính + menu như wireframe | 7 | UX-7 |
| G5 | List view chưa virtualize; group chỉ áp dụng lưới; tag filter lấy từ các mục đã tải | 8 | Virtual Table khi có API đếm/gợi ý tag |
| G6 | Palette `#project` và Overview vẫn đọc store giả `_mock/projects.ts` (+ `useProjectActions.ts`) | — | Chuyển sang `useProjectList`/API khi ui-ux-owner nối lại |
| G7 | Chưa kiểm với screen reader thật; nhánh Linux của `fs/browse` (gốc `/`) chỉ kiểm bằng unit/fake, chưa chạy thật | 6 | UX-7 / CI ubuntu |

## 6. Tóm tắt bàn giao (cho phiên sau)

- **File chính**: `screens/projects/{ProjectsScreen,ProjectDetailScreen,ImportDrawer,FolderBrowser,CreateProjectDrawer,ProjectForm,ModulesPanel,detail-tabs.tsx,project-view.ts,useProjectOps.ts}`, `tabs/{PendingTab,SettingsTab}.tsx`, `api/projects.ts` (hook: `useProjectList`, `usePinnedProjects`, `useProject`, `useCreate/Update/DeleteProject`, `useSetProjectFlag`, `useDetectProject`, `useImportProject`, `useBrowseFolder`, `useProjectModules` + CRUD, `useOpenInIde`, `issuesByField`).
- **Còn dùng mock**: `useProjectActions.ts`, `_mock/projects.ts` (Overview, palette) — không thuộc luồng Projects nữa.
- **Phase 3**: nối Build/Run/Stop (thay `phase3Actions` trong `project-view.ts`), trạng thái chạy/port thật cho card và header, tab Executions.
- **Phase 4**: tab Git, `BranchChip` có ahead/behind/dirty thật.
- Test/e2e: xem mục 1; e2e cần server `DWP_PORT=7801 DWP_DATA_DIR=<tmp> DWP_DEV_UI_PORTS=5181` + vite `DWP_API_PORT=7801 DWP_WEB_PORT=5181`, chạy `--workers=1`.
