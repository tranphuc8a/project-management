# 10 — Thiết kế lại bố cục, ListView, Git, Terminal, đa ngôn ngữ (đề xuất)

> Trạng thái: **ĐỀ XUẤT, chờ người dùng duyệt** (chưa sửa mã). Nguồn: phản hồi review demo (6 ý) + kiểm kê mã tại nhánh `feat/portal-us1-us7`. Ưu tiên theo `08-ux-governance.md`; chỉ dùng Ant Design 6 + token tại `theme.ts`.
> Ảnh hiện trạng: `assets/layout-redesign/current-repo-changes-1280.png` (trang 1280×1309: trang bị kéo dài), `current-git-graph-1280.png` (ảnh gốc từ `docs/ux-reviews/assets`, dữ liệu mock nhỏ nên chưa lộ lỗi cuộn).

Bản đồ phản hồi → mục: (1) quá nhiều chi tiết → B3, C1, D; (2) responsive/scrollbar/bảng dưới → B2, B4, B6, E; (3) ListView → C; (4) ngôn ngữ → F; (5) Terminal + Focus/Fullscreen → B5, E; (6) Git → D.

---

## A. Kiểm kê hiện trạng và nguyên nhân gốc

### A1. Nguyên nhân gốc dùng chung (sửa một lần, hưởng lợi mọi màn)

| # | Nguyên nhân | Dẫn chiếu | Hệ quả |
|---|---|---|---|
| R1 | **Chuỗi chiều cao không bị chặn.** Gốc chỉ có `min-height: 100vh`, không có `height`. `.dwp-main-content{overflow:auto}` và `.dwp-work-area{flex:1;min-height:0}` chỉ có tác dụng khi cha có chiều cao xác định, nên không bao giờ cuộn; **tài liệu (body) cuộn**. | `design-system/global.css:19-21` (body), `:45-47` (`.dwp-root`); `shell/shell.css:1-3` (`.dwp-app-layout`), `:93`, `:151-166` | Nội dung dài → cả trang dài; **Bảng dưới** (`AppShell.tsx:398-411`, `panels.css:3` `flex:0 0 auto`) nằm cuối cột nội dung nên bị đẩy ra ngoài màn hình; sidebar/status bar cuộn theo. Xác nhận bằng ảnh fullPage 1280×1309. |
| R2 | **Chiều cao "số ma thuật"** thay vì lấp đầy vùng cha. | `terminals.css:116,132,294` (`clamp(420px, 100dvh-300px, 900px)`, không biết Bảng dưới); `repositories.css:116` (`.dwp-diff` 520px); `advanced.css:118` (graph 640px), `:709` (pre 260px) | Terminal/diff/graph không co giãn theo vùng còn lại; có Bảng dưới là tràn. |
| R3 | **Chrome xếp chồng trước nội dung**: topbar 40 + `PageHeader` (h1 + mô tả ≈ 70) + padding 16 + (màn Repo) nút Back + thẻ record + thẻ trạng thái Git + dải tab 2 dòng ≈ 330px. Tiêu đề lặp 2 lần (topbar `DWP / title` và h1). | `PageHeader.tsx`, `shell.css:168-209`, `AppShell.tsx:306-312`, `RepositoryDetailScreen.tsx:62-143`, `RepositoryView.tsx:243-321`, `RepoTabs.tsx` | Vùng làm việc thật còn < 40% màn hình. |
| R4 | **Toolbar danh sách luôn mở, không đồng cao.** Projects: 1 search + 7 bộ lọc + 2 nút + 3 chế độ + 4 cỡ = 17 control + dòng đếm + ghi chú nhóm. Nút chế độ/cỡ `size="small"` (24px) cạnh Select/Input (28px) → lệch hàng. | `ListToolbar.tsx:65-133` (`:100,:123`), `ProjectsScreen.tsx:520-629` | Chiếm 2–3 dòng, rối; căn lề không đồng bộ. |
| R5 | **"Cỡ" chỉ đổi CSS.** `sizeScales` chỉ đổi padding/font/min-width. Chỉ Projects (`ProjectsScreen.tsx:221-251`) và Repositories (`RepositoriesScreen.tsx:190-229`) có tầng thông tin, **chỉ ở dạng lưới**. 7 danh sách khác bỏ qua `size`. Bảng: cột cố định, `responsive:['xl']` cứng, không chọn/sắp cột, không nhớ. | `list-model.ts:98-145`; `ExecutionsScreen.tsx:311`, `ProcessesScreen.tsx:422`, `PortsScreen.tsx:265`, `WorkspacesScreen.tsx:223`, `NotificationsScreen.tsx:329`, `WorkflowsScreen.tsx:272,549`, `PortBindingsPanel.tsx:227`; `ProjectsScreen.tsx:296-353` | Đổi cỡ nhìn như zoom, không đổi lượng thông tin. |
| R6 | **Danh sách dài không có vùng cuộn/ảo hóa**: `ListView` render cả trang; phân trang nằm cuối nội dung; lịch sử/graph/file thay đổi/diff render toàn bộ phần đã tải. | `ListView.tsx:75-92`; `ProjectsScreen.tsx:495`; `HistoryPanel.tsx:41-56`; `CommitGraph.tsx:240` (60 commit/trang, nối dài); `ChangesPanel.tsx:137-173`; `DiffPanel.tsx:68-77` (`DIFF_ROW_LIMIT`=1500 + "Hiển thị thêm", `git-model.ts:35`) | List 1000 commit → ≥1000 DOM node và trang kéo dài. |
| R7 | **Master-detail sai chỗ (Git)**: grid `4fr/6fr` + `align-items:start` nên cột cao theo nội dung, không có cuộn riêng; `CommitDetailPanel` xếp dọc meta → body → danh sách file (không giới hạn cao) → diff. Tab "Lịch sử" **không click được** commit (trùng chức năng "Đồ thị"). 13 tab. `CommitPanel` luôn mở 3 checkbox; mỗi dòng file có 2 nút chữ (xuống dòng). | `repositories.css:2-8`; `advanced.css:86-104`; `CommitDetailPanel.tsx:165-236`; `HistoryPanel.tsx`; `RepositoryView.tsx:125-240` + `advanced/index.ts:23-58`; `ChangesPanel.tsx:62-103` | Chọn commit: file thay đổi nằm dưới thân commit, ngoài màn hình; diff 1 file chỉ ~520px nằm trong cột hẹp. |
| R8 | **Terminal bị bao quanh bởi chrome**: toolbar màn + dải session + đầu pane + toolbar pane (8 nút) + hint + Alert; phần xterm chỉ còn `min-height:160px`. | `TerminalsScreen.tsx:305-331`, `SessionTabs.tsx`, `TerminalPane.tsx:518-600,753`, `terminal-pane.css:53` | Ước tính ≈ 320px (≈18 dòng) ở 1280×720 khi không có Bảng dưới; **≈ 200px** khi mở Bảng dưới 280px. (Số ước tính từ CSS, đo thật ở LR-0.) |
| R9 | **Không có tầng ngôn ngữ**: ≈ 3.700 dòng chứa tiếng Việt trong 172 file (screens 3.281, DS 258, panels 80, shell 38, api 21); nhãn điều hướng/tiêu đề cột bằng tiếng Anh (`navigation.tsx:31-90`, `ProjectsScreen.tsx:299-334`, nút "Import Project" cạnh "Clone từ remote"); `lang='vi'` hard-code (`main.tsx:27`, `ThemeProvider.tsx:105`); `'vi-VN'` hard-code 8 chỗ; locale phân trang tự viết (`ListPagination.tsx:5-18`); `ApiClientError.message` từ server là tiếng Anh (vd. "Backup file not found."). | — | Trộn Anh/Việt, không đổi được. |
| R10 | **Khung/spacing không thống nhất**: 2 lớp panel trùng nhau `dwp-project-panel` / `dwp-exec-panel` (64 chỗ dùng), CSS import chéo giữa màn (`RepositoryView.tsx:27-29`); card lồng card; 4 kiểu tab (antd `Tabs` ở Environments, `RepoTabs`, tab bảng dưới, tab Settings); `Splitter` chưa dùng dù governance yêu cầu. Token spacing đã đủ (`--dwp-space-1..8`), vấn đề là không có **vai trò** (gutter, gap khối, chiều cao thanh). | `projects.css:133`, `executions.css:76` | Padding/margin/căn lề lệch giữa màn. |

### A2. Theo màn hình

| Màn | Vấn đề chính (nguyên nhân) |
|---|---|
| Projects / Repositories (danh sách) | R4, R5, R6: toolbar 17 control; cỡ không đổi lượng tin (chỉ lưới); bảng không chọn/đổi thứ tự cột; phân trang cuối trang. |
| Executions, Processes, Ports, Workspaces, Notifications, Workflows | R5, R6: hàng luôn hiện đủ trường (`ExecutionRow.tsx` ~10 trường) bất kể cỡ. |
| Repository detail | R3, R7: ≈330px chrome; Alert thành công/lỗi/đang-merge chèn thêm; nội dung vỡ khi dài. |
| Git › Thay đổi | R6, R7: cột trái = danh sách + form commit (dài), cột phải = diff 520px; nút chữ mỗi file. |
| Git › Lịch sử / Đồ thị | R6, R7: hai tab trùng; commit list + chi tiết kéo dài trang; không biết commit đổi file nào trước khi cuộn xuống. |
| Terminals | R2, R8. |
| Bảng dưới | R1, R2: không chặn trong vùng còn lại; `PANEL_RESERVED_HEIGHT=240` (`panel-model.ts:40-43`) chỉ chừa 176px cho trang ở 1280×720 khi kéo hết cỡ; tab Output 3 hàng điều khiển. |
| Overview, Settings, Environments, Files… | R1, R3, R10 (sẽ hưởng lợi từ Page/PageBar). |

---

## B. Nguyên tắc & hệ bố cục mới

### B1. Nguyên tắc (ràng buộc cho mọi màn)
1. **Một vùng cuộn dọc chính cho mỗi panel**, header/toolbar cố định, không có cuộn toàn trang.
2. **Chrome ≤ 1 thanh mỏng** (PageBar 36px); mọi thứ phụ (bộ lọc, trạng thái, mô tả) thu được và mở lại bằng một nút nhỏ.
3. **Thông tin theo tầng**: lượng thông tin tăng theo cỡ/độ rộng, hành động chính luôn hiện.
4. **Mọi panel ẩn/hiện được, nhớ trạng thái**, có Focus + Fullscreen.
5. **Responsive theo chiều rộng của vùng chứa** (container), không chỉ viewport — sidebar/Bảng dưới làm vùng thật hẹp hơn viewport.
6. **Một thang spacing + vai trò**; không CSS số px thô cho margin/padding/gap.

### B2. Mô hình chiều cao (sửa R1)

```
.dwp-root / .dwp-app-layout     height:100dvh; overflow:hidden        (không còn min-height:100vh)
┌ Topbar 40 ────────────────────────────────────────────────────────────┐
├ Sider ┬ content-column (flex-col, min-height:0, overflow:hidden) ──────┤
│ 208/48│ ┌ Page region (flex:1 1 0, min-height:0) ───────────────────┐  │
│       │ │ PageBar 36 (cố định)                                      │  │
│       │ │ Tray (thu được)                                           │  │
│       │ │ PageBody (flex:1, min-height:0)  ← vùng cuộn DUY NHẤT      │  │
│       │ └────────────────────────────────────────────────────────────┘  │
│       │ ┌ BottomPanel (flex:0 0 auto, chiều cao theo tỉ lệ) ────────┐  │
├───────┴─┴───────────────────────────────────────────────────────────┴──┤
│ Statusbar 24                                                            │
└─────────────────────────────────────────────────────────────────────────┘
```

- **Hai loại trang** (prop `kind` của component DS mới `Page`, khai báo trong bảng route `App.tsx`):
  - `flow` (Overview, Settings, form, danh sách): `PageBody{overflow:auto}`, nội dung chảy bình thường, cuộn **trong** PageBody.
  - `workbench` (Terminals, Repository detail, Files, Executions chi tiết, Workflows canvas): `PageBody{overflow:hidden}`; con tự chia pane, **mỗi pane có cuộn riêng** (xem B6).
- **Bảng dưới** là anh em của Page region (đã đúng cấu trúc, chỉ thiếu chiều cao bị chặn). Quy tắc chiều cao:
  - Lưu **tỉ lệ** `ratio` (mặc định 0,30; 0,15–0,60) thay vì px; `height = clamp(120, ratio × H_col, H_col − PAGE_MIN)`, với `H_col` đo bằng ResizeObserver của content-column, `PAGE_MIN = 320` (workbench) / 240 (flow). Thay `PANEL_RESERVED_HEIGHT=240` cố định.
  - Ba trạng thái: `hidden` · `docked` (kéo đổi cỡ bằng handle + phím mũi tên, đã có) · `maximized` (panel chiếm toàn cột, Page region ẩn bằng CSS, không unmount). Chuyển: nút ⤢ ở header, **double-click header**, lệnh palette; `Ctrl+\`` vẫn là ẩn/hiện.
  - Viewport cao < 600px: tối đa 40% và chrome tự thu; ≤ 767px: Drawer `70dvh` (đã có), thêm grabber.
  - Migrate `dwp.bottomPanel.v1` (px) → `v2` (ratio) khi đọc.
- Ngân sách chiều cao ở **1280×720** (cột nội dung 656 = 720 − 40 − 24; "PageBar" cũng là thanh đầu của màn workbench như RepoBar/TermBar; cột PageBody đã trừ thanh đó):

| Trạng thái | Panel | PageBar+Tray | PageBody |
|---|---|---|---|
| Không Bảng dưới, tray đóng | 0 | 36 | **620** |
| Bảng dưới mặc định (0,30 ≈ 197) | 197 | 36 | **423** |
| Bảng dưới mặc định, tray mở | 197 | 72 | **387** |
| Bảng dưới kéo hết cỡ | H−320 | 36 | ≥ **300** (không bao giờ < PAGE_MIN−36) |
| Focus | 0 | 0 | **720** |

### B3. Page chrome thu gọn được
Component DS mới `Page` + `PageBar` + `Tray` (thay `PageHeader` + khối toolbar riêng của từng màn):

```
PageBar (36px, 1 hàng, nền --dwp-bg, viền dưới)
[h1 16/600 Tiêu đề] [tóm tắt mờ: "340 project · 2 bộ lọc"]  ···  [⚙ Công cụ (2)] [nút chính] [⛶ Focus] [⤢ Toàn màn hình] [⋯]
Tray (mở/đóng, 150ms, nhớ theo màn)
[🔍 Tìm…(240)] [Bộ lọc ▾ (2)] [chip đang áp dụng ×  ×  +1] ··· [Hiển thị ▾]
```
- **Tiêu đề chỉ 1 lần**: bỏ chữ route ở topbar (giữ `DWP` + palette + chuông + giao diện/ngôn ngữ + Bảng dưới). Mô tả trang → icon `?` (tooltip, `aria-describedby`), không chiếm dòng.
- **Tray 2 trạng thái**: mở (1 hàng ≤ 36px, ≥1024px) / đóng (không chiếm chỗ; chỉ còn nút `⚙ Công cụ` trên PageBar kèm **badge số bộ lọc đang bật**). Nút mở trên ≤1024px dùng Popover thay vì chèn hàng. Mặc định: mở trên ≥1280px, đóng dưới đó; lưu theo màn (`dwp.layout.v1`). Phím `/` mở tray + focus ô tìm; `Ctrl+Shift+L` bật/tắt tray.
- **Trạng thái (kết nối, tự làm mới, đếm)** gom vào PageBar dạng chấm + tooltip; lỗi/cảnh báo chỉ hiện **một dải thông báo 1 dòng** dưới PageBar khi có (mở rộng được), không còn khối Alert chồng nhiều lớp.
- Mọi control trong tray/PageBar cao **28px** (`--dwp-control-height`); cấm `size="small"` ở toolbar (chỉ cho hàng trong bảng/đầu pane: 24px).

### B4. Breakpoint
- **Viewport (shell)**: ≥1280 sidebar mở 208 · 1024–1279 sidebar tự thu 48 · 768–1023 như trên + tray dạng Popover · ≤767 điều hướng = Drawer, Bảng dưới = Drawer (giữ theo `05-uiux-spec.md §9`, `AppShell.tsx:46-63`).
- **Container (vùng PageBody)** — dùng CSS `@container` (Chrome 105+/Safari 16+/Firefox 110+) và hook `useContainerSize(ref)` khi cần đổi cấu trúc: `xs` <640 · `narrow` 640–899 · `medium` 900–1199 · `wide` ≥1200. Master-detail dùng các mốc này (D). `PageBody` đặt `container-type:inline-size`.
- Chiều cao: xem B2.

### B5. Chế độ Focus và Fullscreen

| | **Focus** | **Fullscreen** |
|---|---|---|
| Mục đích | Chỉ chức năng chính của màn/tab | Focus + chiếm cả màn hình thiết bị |
| Ẩn | Sidebar, topbar, statusbar, Bảng dưới, PageBar, Tray, dải thông báo; (Git: header repo + thanh trạng thái; giữ dải tab 28px) | Như Focus + `document.documentElement.requestFullscreen()` |
| Giữ | Vùng chính của màn (Terminal: lưới pane; Git: master-detail của tab; Danh sách: list + ListFooter) | idem |
| Nút | Icon `⛶` ở PageBar (vị trí cố định, ngoài cùng bên phải) + mục trong `⋯` + lệnh palette | Icon `⤢` cạnh Focus |
| Phím | `Ctrl+Shift+F` (bật/tắt) | `Ctrl+Shift+Enter` (bật/tắt) |
| Thoát | `Esc` (**trừ** khi focus ở xterm/ô nhập/dialog đang mở — Esc thuộc về chúng), nút **pill nổi** "Thoát Focus (Ctrl+Shift+F)" góc trên-phải (luôn có, 24px, mờ khi không hover), chord phím | `Esc` do trình duyệt xử lý; app lắng nghe `fullscreenchange` để đồng bộ trạng thái |
| Lưu | Theo màn trong `dwp.layout.v1`; chỉ **Terminals và Repository** khôi phục Focus khi quay lại (các màn khác luôn vào ở chế độ thường) | Không lưu (trình duyệt đòi thao tác người dùng) |

Cài đặt: `ViewModeProvider` (zustand đã có trong dependencies) đặt `data-view="normal|focus|fullscreen"` trên `.dwp-app-layout`; **ẩn bằng CSS (grid-template/`display:none`), không unmount** để xterm/diff giữ phiên, nhận ResizeObserver tự refit (`TerminalPane.tsx:364-379`). Gọi `requestFullscreen` trên `documentElement` (không phải một div) để Modal/Dropdown của antd (portal vào body) vẫn hiện. Ẩn nút nếu `document.fullscreenEnabled === false` (iOS). Thông báo `aria-live`: "Đã vào chế độ Focus. Nhấn Ctrl+Shift+F để thoát." Trả focus về phần tử trước đó khi thoát. Đăng ký trong `isEditableTarget` flow của `AppShell.tsx:179-225` và bảng phím tắt `?`; có thể gán lại qua UI profile.

### B6. Cuộn và scrollbar
- Token mới: `--dwp-scrollbar-size: 8px`, thumb = `--dwp-control-border`, track trong suốt; class tiện ích `.dwp-scroll{overflow:auto; scrollbar-width:thin; scrollbar-gutter:stable; overscroll-behavior:contain}` (+ `::-webkit-scrollbar` đọc cùng token). Áp cho PageBody, pane, panel, bảng.
- **Quy tắc**: trong một vùng không có hai bộ cuộn dọc lồng nhau (trừ Popover/Select dropdown). Header cố định bằng `position:sticky` (bảng antd: prop `sticky` trỏ `getContainer` về vùng cuộn) hoặc bằng cấu trúc flex (header ngoài vùng cuộn).
- Cuộn ngang chỉ trong vùng chứa bảng (cột tên sticky-left), không bao giờ ở body.
- Kiểm tự động: không có cặp tổ tiên–hậu duệ cùng `overflow-y:auto` đang tràn (AC-1).

### B7. Thang spacing và vai trò (đồng bộ padding/margin/căn lề)
Giữ thang `--dwp-space-1..8` = 4/8/12/16/24/32 (một thang duy nhất). Thêm **token vai trò** trong `theme.ts` (alias, không số mới):

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--dwp-gutter` | 16 (container ≥900) · 12 (640–899) · 8 (<640) | lề trái/phải mọi vùng; phần tử đầu mỗi vùng căn vào gutter |
| `--dwp-gap-block` | space-3 (12) | khoảng giữa các khối |
| `--dwp-gap-inline` | space-2 (8) | giữa control cùng hàng |
| `--dwp-gap-tight` | space-1 (4) | icon–chữ, chip |
| `--dwp-pad-pane` | space-2 (8) | padding trong pane dày (danh sách/diff) |
| `--dwp-pad-form` | space-3 (12) | padding form/panel cài đặt |
| `--dwp-bar-height` | 36 | PageBar, tray, thanh đầu pane |
| `--dwp-row-height` | 28 (dense) / 32 | hàng danh sách file/commit |

- Thay `dwp-project-panel`/`dwp-exec-panel` bằng **một** component DS `Panel` (không viền thẻ; phân tách bằng đường kẻ, "ít Card"); tiêu đề mục 13/600 (không h2 20px trong panel).
- Một kiểu tab: component DS `TabStrip` (role=tablist, một hàng, cuộn ngang, đã có a11y từ `RepoTabs`) dùng cho Repo, Settings, Environments, Bảng dưới.
- Dùng antd `Splitter` (đã nêu ở governance §1) cho mọi master-detail; kích thước pane lưu theo `key` (`dwp.layout.v1`).
- Chặn tái phạm: unit test `layout-tokens.test.ts` quét `apps/web/src/**/*.css` + `style={{…}}` không có px thô trong margin/padding/gap/inset (hiện: 6 dòng CSS + ~44 inline style cần rà).

---

## C. ListView v2

### C1. Toolbar thu gọn
- **Nút `⚙ Công cụ (n)`** trên PageBar bật/tắt Tray (B3). Khi mở, Tray **một hàng**: `Tìm` · `Bộ lọc ▾` · chip bộ lọc đang bật (tối đa 3, `+n`) · `Hiển thị ▾`.
- **Bộ lọc** (Popover, form dọc): ngôn ngữ, tag, trạng thái, sắp xếp + thứ tự, nhóm, "Hiện đã lưu trữ"; nút `Bỏ lọc`. Projects: 7 control → 1 nút. Dòng đếm đưa vào tóm tắt PageBar; ghi chú "nhóm chỉ áp dụng trong trang này" thành tooltip trên tuỳ chọn Nhóm.
- **Hiển thị** (Popover): Chế độ (Lưới/Danh sách/Bảng — cũng có Segmented 3 icon luôn thấy trên Tray), **Cỡ** (Nhỏ/Vừa/Lớn/Rất lớn, Radio), **Cột** (chỉ khi Bảng), Số dòng/trang, `Đặt lại hiển thị`.
- Hành động chính (Import/Clone…) → PageBar (1 nút primary + `⋯`). Mọi control cao 28px, căn baseline một hàng; không còn `size="small"` ở toolbar.
- Trạng thái nhớ theo `useListView(key)` (đã nhớ mode/size/pageSize) + `trayOpen`; URL vẫn phản ánh `view,size,page,pageSize,search`.

### C2. Tầng thông tin theo cỡ (thay vì chỉ đổi font)
**Nguyên tắc**: 4 tầng tích luỹ (Nhỏ ⊂ Vừa ⊂ Lớn ⊂ Rất lớn). Mỗi trường khai báo `minTier`. Card (lưới), hàng (danh sách) và cột mặc định (bảng) **cùng đọc một registry trường**. Hành động chính (Chạy/Dừng/Mở/Hủy) luôn hiện ở mọi tầng; chỉ nhãn chữ rút thành icon ở tầng Nhỏ. Cỡ còn đổi mật độ (pad/font) như hiện nay.

**Projects** (`ProjectListItemDto`)

| Trường | Nhỏ | Vừa | Lớn | Rất lớn |
|---|---|---|---|---|
| Avatar + tên (+ chip "Lưu trữ") | ● | ● | ● | ● |
| Yêu thích / Ghim | chỉ icon nếu đang bật | nút bật/tắt | ● | ● |
| Chạy/Dừng (hành động chính) | icon-only (1 nút) | Build/Run/Stop | ● | ● |
| Menu `⋯` | ● | ● | ● | ● |
| Ngôn ngữ · framework | — | ● | ● | ● |
| Tag | — | 2 + "+n" | tất cả | tất cả |
| Đường dẫn | tooltip | tooltip | rút gọn giữa | đầy đủ |
| Cổng mặc định | — | — | ● | ● |
| Cập nhật | — | — | tương đối ("2 giờ trước") | tuyệt đối + ngày tạo |
| Mô tả | — | — | 1 dòng | 3 dòng |
| Action | — | — | số lượng | chip tên (≤6, "+n") |

**Executions** (`ExecutionDto`)

| Trường | Nhỏ | Vừa | Lớn | Rất lớn |
|---|---|---|---|---|
| Tên action + StatusTag (chấm + nhãn ngắn) | ● | ● | ● | ● |
| Thời điểm (bắt đầu/xếp hàng) | tương đối | tương đối | tuyệt đối | tuyệt đối |
| Hủy (khi đang chạy) | icon | ● | ● | ● |
| Project | — | ● | ● | ● |
| Thời lượng | — | ● | ● | ● |
| Lệnh (1 dòng, mono) | — | — | ● | ● (2 dòng) |
| Lần `n/max`, exit code | — | — | ● | ● |
| queuedAt/startedAt/endedAt, signal, timeout | — | — | — | ● |
| `rerunOf` (link), id rút gọn | — | — | — | ● |

**Processes** (`ProcessDto`)

| Trường | Nhỏ | Vừa | Lớn | Rất lớn |
|---|---|---|---|---|
| Tên + chấm trạng thái + pid | ● | ● | ● | ● |
| Dừng (nếu `canStop`) | icon | ● | ● | ● |
| RSS | — | ● | ● | ● |
| Quan hệ (managed/orphan/project) | — | ● | ● | ● |
| CPU time, user, threads, ppid, bắt đầu lúc | — | — | ● | ● |
| Dòng lệnh đầy đủ (2 dòng) | — | — | — | ● |
| kernelState, executionId (link), rootPid/depth, `lostReason` | — | — | — | ● |

**Ports** (`PortListenerDto`)

| Trường | Nhỏ | Vừa | Lớn | Rất lớn |
|---|---|---|---|---|
| Cổng + tên tiến trình chủ | ● | ● | ● | ● |
| Mở / Giải phóng | icon | ● | ● | ● |
| Địa chỉ · tcp4/tcp6 | — | ● | ● | ● |
| pid + managed | — | ● | ● | ● |
| Gán cho (tên project) | — | ● | nhãn binding | nhãn binding |
| user, trạng thái process | — | — | ● | ● |
| args của chủ, executionId/actionId (link) | — | — | — | ● |

**Repositories** (`RepoDto`)

| Trường | Nhỏ | Vừa | Lớn | Rất lớn |
|---|---|---|---|---|
| Avatar + tên + loại (Git/Không phải Git/Mất) | ● | ● | ● | ● |
| Nhánh (cache) | ● | ● | ● | ● |
| Mở / git init / Làm mới (theo trạng thái) | icon | ● | ● | ● |
| Tag | — | 2 + "+n" | tất cả | tất cả |
| Đường dẫn | tooltip | tooltip | rút gọn | đầy đủ |
| Project dùng thư mục này | — | — | ● | ● |
| Cập nhật | — | — | tương đối | tuyệt đối + `createdAt`, `lastCheckedAt` |
| Mô tả | — | — | 1 dòng | 3 dòng |

**Workspaces / Notifications / Workflows**: áp dụng cùng khung — Nhỏ = tên + trạng thái + hành động chính; Vừa = + số member/mức độ/nhãn phụ; Lớn = + mô tả, thời gian tương đối; Rất lớn = + chi tiết (id, thời gian tuyệt đối, liên kết). Bảng trường chi tiết do WP migrate từng màn chốt theo đúng quy tắc này và đưa vào `component-specs.ts`.

### C3. Dạng bảng: chọn cột, đổi thứ tự, lưu bền
- Mỗi cột là một trường registry: `{id, label, minTier, priority(1-5), width, required?, sortable?}`. `required` (tên, thao tác) không ẩn được.
- Popover **Cột** (trong `Hiển thị`): mỗi dòng `[☑] Nhãn [↑][↓] [⠿]`; nút `↑/↓` (aria-label "Chuyển cột Tag lên vị trí 3") là cơ chế chính; kéo-thả HTML5 native là bổ trợ (không thêm thư viện); `Alt+↑/↓` trên dòng đang focus; `aria-live` báo vị trí; `Đặt lại theo cỡ`.
- Mặc định cột hiển thị = trường có `minTier ≤ cỡ hiện tại`. Khi người dùng đã chỉnh (`custom:true`), lựa chọn của họ **thắng** cỡ.
- Lưu: `dwp.list.<key>.cols.v1 = {order:string[], hidden:string[], custom:boolean}`; cột không còn tồn tại bị bỏ, cột mới chèn theo `order` mặc định. (Sau này đồng bộ vào UI profile — không chặn.)
- Hẹp theo container: cột ẩn tự động theo `priority` giảm dần **chỉ khi chưa `custom`**; còn lại cuộn ngang trong vùng bảng. Bỏ `responsive:['xl']`.
- Bảng: tiêu đề sticky, sắp xếp bằng click tiêu đề (đồng bộ với Bộ lọc/Sắp xếp). Cột rộng cố định → thêm kéo đổi rộng ở v2.1 (ngoài phạm vi).

### C4. Vùng cuộn, phân trang, ảo hóa
- `ListView` nằm trong `ListRegion` (flex-col): [danh sách `.dwp-scroll` flex:1] + **ListFooter 32px cố định đáy vùng**: `1–25 / 340 · ‹ 1 2 3 › · 25/trang`. Không còn phân trang ở cuối trang.
- Bảng > 60 dòng/trang: bật `Table virtual` (antd) với `scroll.y` đo bằng ResizeObserver; ≤60: bảng thường + `sticky`. Lưới/danh sách ≤100 phần tử (pageSize tối đa) nên không cần ảo hóa; DOM bị chặn bởi pageSize.
- Danh sách phân trang server (processes/ports theo `hasMore`) giữ nút Trước/Sau trong ListFooter.
- Trạng thái đủ: loading (Skeleton đúng hình dạng), empty (CTA), error (Retry), lọc rỗng (`Bỏ lọc`), disabled/success như hiện có.

### C5. API đề xuất (DS, rút gọn)
```ts
type Tier = 1 | 2 | 3 | 4;                       // Nhỏ…Rất lớn, map từ ListSize
type ListField<T> = { id: string; label: TKey; minTier: Tier; priority: 1|2|3|4|5;
  width?: number; required?: boolean; sortable?: boolean;
  render: (item: T, ctx: { tier: Tier; mode: ViewMode }) => ReactNode };
<ListView items getKey mode size fields identity={…} actions={…} columns={useListColumns(key, fields, size)} />
```
`renderCard/renderRow/columns` cũ vẫn chạy (tương thích) cho tới khi từng màn migrate; `ListToolbar` cũ được giữ làm alias cho tới LR-4d.

---

## D. Repositories / Git v2

### D1. Khung trang (workbench) — bỏ ≈330px chrome
```
RepoBar 36:  ← Repositories / alpha-web [Git] · ⎇ main ↑1 ↓0 · ● 1 staged 2 sửa 1 mới ··· [⟳] [Đồng bộ ▾] [ⓘ] [⋯] [⛶][⤢]
Strip 28 (1 dòng, 1 vùng cuộn ngang): 1 dải thông báo 1 dòng CHỈ khi có (merge/rebase dở, lỗi, xung đột)
TabStrip 32: Thay đổi · Lịch sử · Nhánh · Stash · Xung đột* · Nâng cao
Tab body (flex:1, overflow:hidden; pane tự cuộn)
```
- Thẻ "record" (path, mô tả, tag, project dùng) → Popover `ⓘ Thông tin repo`; "Sửa thông tin / Xóa khỏi danh sách…" → `⋯`. Thẻ "Trạng thái Git" → chip trong RepoBar (nhánh, ahead/behind, tóm tắt thay đổi; bấm chip nhánh → tab Nhánh).
- `Đồng bộ ▾` = split-button (Fetch/Pull/Push, badge ↑↓) mở **Drawer Đồng bộ** (nội dung `SyncPanel` hiện có); `?tab=sync` cũ mở Drawer.
- Thông báo: **thành công → toast** (`message.success`, kèm "Xem output" mở Drawer nếu có `output`); **lỗi / merge dở / xung đột → dải 1 dòng** có nút hành động và mở rộng chi tiết; hết 3 loại Alert chồng nhau (`RepositoryView.tsx:278-318`).

### D2. 13 tab → 6 (giữ alias `?tab=` cũ)

| Tab mới | Gộp từ | Ghi chú |
|---|---|---|
| **Thay đổi** | Thay đổi + (Commit form) | master-detail D3 |
| **Lịch sử** | Lịch sử + Đồ thị (+ So sánh ref) | một danh sách ảo hóa, bật/tắt cột graph; master-detail D4; `?tab=graph` → đây |
| **Nhánh** | Nhánh, Remote, Tag | Segmented `Nhánh \| Remote \| Tag` trong tab; panel hiện có giữ nguyên nội dung |
| **Stash** | Stash | master-detail giống D4 (danh sách | file + diff) |
| **Xung đột** | Xung đột | chỉ hiện khi có xung đột/thao tác dở (badge + tự chuyển tới) |
| **Nâng cao** | Thao tác, Reflog, Nguy hiểm | Segmented; vùng nguy hiểm luôn có ConfirmDialog nêu hệ quả (không đổi) |

Tab Nhánh/Nâng cao/Remote/Tag là "flow" bên trong tab: thân tab `overflow:auto` một cuộn.

### D3. Thay đổi (Changes): danh sách file | diff rộng
```
┌ Pane Files (Splitter, mặc định 30%, min 240, thu về 0) ┬ Pane Diff (còn lại) ───────────────────────┐
│ [🔍 lọc đường dẫn…]            [Stage all ▾] [⋯]        │ path · +3 −1 · [Inline|Hai cột*] [◀ ▶ file] [⤢ Phóng to] │
│ ▾ Xung đột (0)   (đóng nếu 0)                           │ ┌ vùng diff: cuộn dọc+ngang, ảo hóa dòng ──────────┐ │
│ ▾ Đã stage (1)                                          │ │ 1  1   context                                   │ │
│ ▾ Chưa stage (2)    ← danh sách ảo hóa, cuộn riêng      │ │ 3     − const a = 1;                             │ │
│ ▾ Chưa theo dõi (1)                                     │ │ ...                                              │ │
├─────────────────────────────────────────────────────────┤ └──────────────────────────────────────────────────┘ │
│ ▸ Commit (1 file)  [Thông điệp… 1 dòng      ] [Commit]  │                                                       │
└─────────────────────────────────────────────────────────┴───────────────────────────────────────────────────────┘
```
- **Hàng file 28px**: `[K] thư-mục/ **tên-file**   +3 −1` (tên-file đậm, thư mục mờ, cắt giữa); nút **icon** Stage/Bỏ stage, `⋯` (Bỏ thay đổi…/Xóa file… vẫn qua ConfirmDialog) hiện khi hover/focus/chọn. Chữ + chữ cái loại thay đổi giữ cho a11y (không chỉ màu).
- **Commit** thành dock đáy pane Files, gập: 1 dòng input + nút; mở rộng ra textarea; 3 checkbox (cho phép rỗng, Signed-off-by, amend) vào Popover `Tuỳ chọn`. `Ctrl+Enter` commit (đã có).
- **Diff**: header cố định; thân diff lấp toàn chiều cao pane (`flex:1`, bỏ `max-height:520px`), dòng cao cố định 20px, **ảo hóa theo dòng** (thay `DIFF_ROW_LIMIT`+"Hiển thị thêm"); số dòng sticky trái; `[`/`]` hunk trước/sau; `n`/`p` file kế/trước (khi focus ở diff). `⤢ Phóng to diff` thu pane Files về 0 (Esc hoặc nút quay lại); **Hai cột (side-by-side)** là tuỳ chọn khi container ≥1000px (WP D3-2).
- Bàn phím danh sách file: `↑/↓` chọn (diff đi theo, debounce 120ms), `S` stage/bỏ stage mục chọn, `Enter` focus diff, `Space` chọn nhiều (stage hàng loạt).
- File nhị phân/rỗng/quá lớn: thông báo ngay trong pane diff (giữ chuỗi hiện có).

### D4. Lịch sử: danh sách commit ảo hóa | chi tiết (file + diff)
```
wide ≥1200:  [Commit list 28%] [Files changed 24%] [Diff 48%]      (3 pane, Splitter)
medium 900-1199: [Commit list 36%] | [Files changed (trên, 30% cao, kéo được) / Diff (dưới)]
narrow/xs <900: 1 pane + ← Quay lại:  Danh sách → Chi tiết (Segmented Tệp | Diff)
```
- **Thanh công cụ mỏng** (thu được): `[Phạm vi ▾ Tất cả/HEAD/chọn nhánh]` `[🔍 subject/tác giả/sha]` `[◐ Đồ thị]` `[⟳]` `[So sánh…]`. Phạm vi nhánh thay Checkbox + Select hiện tại.
- **Danh sách**: `role="grid"` giữ `aria-rowcount/aria-rowindex` (đã có ở `CommitGraph.tsx`), hàng 28px, **ảo hóa** (hook `useWindowedList` tự viết ~60 dòng, overscan 10); nạp trang kế khi cuộn cách đáy 10 hàng (`IntersectionObserver`), giữ nút "Tải thêm" làm dự phòng a11y/lỗi. Làn đồ thị vẽ SVG từng hàng như cũ (có thể tắt để nhẹ hơn). Cuộn tới hàng chưa mount khi dùng phím/`Tìm sau`: tính offset theo `index × rowHeight`.
- **Chi tiết commit — thứ tự mới**: (1) header: subject (≤2 dòng) + sha (copy) + `Hành động ▾` + `⤢`; (2) **Danh sách file thay đổi + `+/−` (đây là câu trả lời cho "commit này đổi gì")**, auto chọn file đầu; (3) diff file; (4) "Thông tin commit" (tác giả · ngày · cha · nhãn, body) là một dòng gập được ở dưới header, mở ra khi cần.
- Chọn commit bằng `↑/↓/Enter`, detail cập nhật debounce 150ms + prefetch; chọn file gọi `getCommitDetail(sha, path)` (`api/git-advanced.ts:95`, contract `docs/21` có `?path` lọc patch) để **mỗi file có hạn mức 256KB riêng** thay vì cắt cả commit. Đề xuất (không chặn): backend trả thêm `stats {files,+,-}` cho từng commit trong danh sách để hiện chip "3 file +120 −8" ngay trên hàng (hiện `GitGraphCommit` chưa có).
- Commit merge: chọn cha (mặc định cha đầu, như contract). So sánh 2 ref: mở trong cùng pane chi tiết (đã có), có nút quay lại.

### D5. Ẩn/hiện, Focus, Fullscreen trong Git
- Mọi pane có nút thu (⟨/⟩) và nhớ kích thước (`Splitter` + `dwp.layout.v1`). `Ctrl+Shift+F` Focus = ẩn shell, RepoBar, dải thông báo, giữ TabStrip 28 + tab body; Fullscreen thêm Fullscreen API. Khôi phục Focus của Repository khi quay lại (B5).
- Ngân sách ở 1280×720, **Bảng dưới mặc định**: RepoBar (thay PageBar) + TabStrip 32 → vùng pane ≈ 391 → thân diff ≈ 359 (≈18 dòng); **đóng Bảng dưới** ≈ 588 → diff ≈ 556 (≈27 dòng); **Focus** ≈ 692 → diff ≈ 660. Pane Files thu về 0 → diff rộng ≈ 1070px.

### D6. Responsive (container)
`wide` 3 pane/2 pane như trên · `medium` 2 pane (list | chi tiết dọc) · `narrow` 1 pane + Quay lại · `xs` thêm: RepoBar rút còn tên + `⋯`. TabStrip luôn một hàng cuộn ngang, tab đang chọn tự `scrollIntoView`.

---

## E. Terminals và Bảng dưới v2

### E1. Terminals (workbench)
```
TermBar 36 (1 hàng thay toolbar + dải session):
[● server ×][● tests ×][○ old][+]  ····  [Chia ▾][Profile][Hiển thị ▾][⛶][⤢]
Lưới pane (flex:1, 100% chiều cao còn lại — bỏ clamp(…100dvh−300px…)):
┌ xterm (lấp đầy) ──────────────────────────────────────────┐ ← overlay mini-toolbar 24px góc trên-phải: [🔍][⋯]
│                                                           │   (tự ẩn khi không hover/focus; Alert kết nối = 1 dải overlay)
└───────────────────────────────────────────────────────────┘
Footer pane 20: ● live · alpha-web · /work/alpha-web · 120×30            [?]
```
- Gộp "Mở terminal mới" + dải session vào **một thanh**; tab session có chấm trạng thái, đổi tên bằng double-click/F2, đóng ×; tên project/cwd vào tooltip + footer (chỉ hiện đầu pane khi nhiều pane).
- Toolbar pane 8 nút → overlay: `Tìm` + `⋯` (Sao chép, Dán, Tạm dừng, Rời, Cuộn xuống, Tải output, Phím đặc biệt). Hint phím (dòng cuối) → nút `?` Popover. Chia màn hình giữ 1/2 cột/2 hàng/lưới 4 (flex, `Splitter` ở v2.1).
- **Focus**: chỉ lưới pane (TermBar thu thành pill + hover mép trên 4px hiện lại); Esc **không** thoát khi đang trong xterm (thuộc về vim/tmux) → dùng `Ctrl+Shift+F` hoặc pill. **Fullscreen**: như B5. Kích thước thật được xterm tự refit qua ResizeObserver.
- Ngân sách 1280×720: không Bảng dưới → host ≈ **584px** (≈34 dòng, hiện ≈ 320px); Bảng dưới mặc định → ≈ **387px**; Focus ≈ **684px**.

### E2. Bảng dưới
- Hàng header 32px: tab trái; phải: `⤢ Tối đa` · `⌄ Ẩn`. Double-click header = tối đa. 4 tab giữ (Terminals, Output, Executions, Tasks).
- Tab Output 3 hàng điều khiển → **1 hàng**: Select execution · Switch "Tự chuyển" (icon+tooltip) · Segmented `Tất cả/stdout/stderr` · `⏸` · `Mở chi tiết` · `Dừng` (hành động chính luôn hiện; còn lại vào `⋯` khi hẹp).
- Tab Terminals của bảng chỉ liệt kê phiên (không phải terminal thật): giữ; trên route `/terminals` mặc định **đóng** và có gợi ý "dùng màn Terminals".
- Chiều cao/tối đa/migrate: B2. Chạy trong lúc Focus: ẩn (CSS), vẫn nhận dữ liệu.

---

## F. Đa ngôn ngữ (i18n)

> Kiểm kê chuỗi chi tiết và đề xuất song song nằm ở `11-i18n-audit.md` (số liệu tinh hơn; nếu lệch với F1–F4 thì ưu tiên tài liệu đó và hợp nhất khi duyệt). Ở đây chỉ chốt phần liên quan tới bố cục và kế hoạch WP.

### F1. Kiến trúc (không thêm dependency)
- `apps/web/src/i18n/`: `locales/vi.ts` (**nguồn**, `as const`), `locales/en.ts` (kiểu `Dictionary<typeof vi>` → thiếu/thừa khoá là lỗi biên dịch), `I18nProvider` + hook `useT()` → `t('projects.toolbar.search')` (khoá gõ có gợi ý, kiểu template-literal path), tham số `{n}`, số nhiều bằng `Intl.PluralRules`. `useFormat()` bọc `Intl.DateTimeFormat/RelativeTimeFormat/NumberFormat` theo locale (thay `'vi-VN'` hard-code, `formatUpdated`…).
- antd: `ConfigProvider locale={viVN|enUS}` (gói locale đi kèm antd) trong `ThemeProvider.tsx`; bỏ `paginationLocale` tự viết. `document.documentElement.lang` theo ngôn ngữ (bỏ hard-code `main.tsx:27`, `ThemeProvider.tsx:105`).
- Lưu: `localStorage dwp.ui.language ∈ {vi,en,system}`, đọc **trước first paint** cùng `prepareThemeBeforeFirstPaint` (`main.tsx:15-37`); thêm tuỳ chọn `language` vào UI profile (`settings-model.ts` đã giữ khoá lạ khi lưu → chỉ cần thêm trường; backend không đổi). Mặc định `vi` (giữ hành vi và e2e hiện tại); `system` theo `navigator.language`.
- UI chuyển: mục "Ngôn ngữ / Language" trong dropdown Giao diện của topbar (không thêm nút mới) + Settings › Giao diện + lệnh palette.

### F2. Quy tắc thuật ngữ (giảm "chỗ Anh chỗ Việt")
Tiếng Việt: dịch mọi thứ **trừ** thuật ngữ Git/CLI chuẩn (commit, push, pull, fetch, merge, rebase, stash, tag, remote, diff, reflog, cherry-pick, revert, reset, HEAD, SHA, terminal, shell, port-kiểu-số, stdout/stderr). Tiếng Anh: dịch đầy đủ, không còn chữ Việt. Đề xuất nhãn điều hướng vi: Tổng quan · Dự án · Không gian làm việc · Lượt chạy · Terminal · Tiến trình · Cổng · Kho Git · Môi trường · Quy trình · Tệp · Thông báo · Cài đặt (en: Overview · Projects · Workspaces · Executions · Terminals · Processes · Ports · Repositories · Environments · Workflows · Files · Notifications · Settings). Bảng thuật ngữ đầy đủ nằm trong `i18n/glossary.md` (WP LR-I0), **người dùng duyệt** (Q1).

### F3. Chuỗi từ server
- `ApiClientError` có `code` (8 mã chung, `packages/contracts/src/errors.ts`) và `details.errorCode` (mã Git/module). Lớp `i18n/errors.ts`: `describeError(error, t)` tra `errors.<code>` rồi `errors.<module>.<errorCode>` kèm tham số từ `details`; **không có mã → hiện `message` gốc kèm nhãn mờ "Nội dung từ máy chủ"**. Chuyển nội dung `describeGitError` (`git-model.ts:494`), `describeRepoError`, `describeTerminalError` thành khoá từ điển.
- Việc cần kiểm kê (LR-I3): quét `packages/modules` các `*Error('CODE', 'English message')` để lập danh sách mã; đề xuất backend (không làm ở đây) đảm bảo **mọi lỗi người dùng nhìn thấy đều có mã ổn định**. Output tiến trình/stderr Git là dữ liệu, không dịch.

### F4. Kiểm soát
- Unit: `en` ⊇ `vi` khoá, đủ tham số `{…}`.
- Ratchet: `scripts/check-i18n.mjs` đếm literal tiếng Việt trong `.tsx/.ts` ngoài `i18n/` và test, so với `scripts/i18n-baseline.json` (3.700 → chỉ giảm). **Quy tắc: WP nào chạm một màn thì chuyển hết chuỗi của màn đó sang từ điển trong cùng WP** (tránh làm hai lần).
- E2E: chuyển EN → không còn ký tự tiếng Việt `/[À-ỹ]/` trong `innerText` của 10 route chính (dữ liệu mock dùng ASCII); chuyển VI → không có từ trong danh sách đen ("Settings", "Projects"…) ở nav/tiêu đề cột. Test hiện có đặt `dwp.ui.language=vi` trong `beforeEach` để không đổi hành vi.

---

## G. Kế hoạch triển khai theo gói việc (WP)

Cỡ: **S** ≤ 0,5 ngày · **M** 1–2 ngày · **L** 3–5 ngày (agent FE). Mọi WP: không có cuộn toàn trang, dark+light, 1280/1024/768, axe 0 critical/serious, chuỗi mới dùng `t()` (sau LR-I0), cập nhật `component-specs.ts` + `/_ds`, ghi `docs/ux-reviews/<màn>.md`.

| WP | Nội dung | Cỡ | Phụ thuộc | File chính |
|---|---|---|---|---|
| **LR-0** | Đo baseline (chiều cao vùng chính, số DOM, số control toolbar) bằng script Playwright → `assets/layout-redesign/baseline.json`; test khung `layout-tokens.test.ts` | S | — | `e2e/layout-support.ts` (mới), test mới |
| **LR-1** | Mô hình chiều cao (B2) + `Page/PageBar/Tray` + `Panel` + `TabStrip` + token vai trò (B7) + scrollbar token (B6) + `useContainerSize` + `Splitter` bọc + `useWindowedList`; bỏ tiêu đề lặp ở topbar; `App.tsx` khai báo `kind` cho 13 route | **L** | LR-0 | `global.css`, `shell.css`, `AppShell.tsx`, `PageHeader.tsx`→`Page.tsx`, `theme.ts`, `App.tsx`, `design-system/*` |
| **LR-I0** | Hạ tầng i18n: provider, `useT/useFormat`, antd locale, lưu + chuyển ngôn ngữ, glossary, ratchet, migrate shell/DS/panels (≈400 dòng) | M | LR-1 (không bắt buộc, song song được) | `src/i18n/**`, `main.tsx`, `ThemeProvider.tsx`, `AppShell.tsx`, `navigation.tsx`, `scripts/check-i18n.mjs` |
| **LR-2** | Bảng dưới v2 (B2/E2): ratio, clamp, maximize, migrate v2, Output 1 hàng | M | LR-1 | `panels/*`, `panel-model.ts`, `AppShell.tsx` |
| **LR-3** | Focus/Fullscreen (B5): `ViewModeProvider`, pill, phím, palette, lưu theo màn | M | LR-1, LR-2 | `shell/*`, `design-system/ViewMode*` |
| **LR-4a** | ListToolbar v2 + Tray + ListFooter + vùng cuộn + bảng sticky/virtual; áp cho **Projects** | M | LR-1, LR-I0 | `design-system/ListView/*`, `ProjectsScreen.tsx` |
| **LR-4b** | Registry trường + 4 tầng (C2); áp Projects, Repositories | M | LR-4a | `list-model.ts`, `ListView.tsx`, 2 screen |
| **LR-4c** | Quản lý cột (C3): chọn/đổi thứ tự/lưu | M | LR-4b | `ListView/ColumnManager.tsx`, `useListColumns.ts` |
| **LR-4d** | Migrate Executions, Processes, Ports(+Bindings), Workspaces, Notifications, Workflows theo bảng tầng | **L** | LR-4c | 8 screen |
| **LR-5a** | RepoBar + dải thông báo + TabStrip 6 tab + alias `?tab=` + Drawer Đồng bộ | M | LR-1, LR-3 | `RepositoryDetailScreen.tsx`, `RepositoryView.tsx`, `RepoTabs.tsx`, `SyncPanel.tsx` |
| **LR-5b** | Changes master-detail + file list ảo hóa + commit dock + DiffView v2 (ảo hóa dòng, hunk/file nav, phóng to) | **L** | LR-5a | `ChangesPanel.tsx`, `CommitPanel.tsx`, `DiffPanel.tsx`, `repositories.css` |
| **LR-5c** | Lịch sử hợp nhất + commit list ảo hóa + chi tiết (file-first, per-file patch), Stash theo cùng mẫu | **L** | LR-5a, LR-5b (DiffView) | `advanced/HistoryGraphTab.tsx`, `CommitGraph.tsx`, `CommitDetailPanel.tsx`, `StashTab.tsx` |
| **LR-5d** | Nhánh/Remote/Tag gộp, Nâng cao gộp, Xung đột có điều kiện | M | LR-5a | `BranchesPanel`, `RemotesPanel`, `TagsPanel`, `OperationsTab`, `ReflogTab`, `DangerPanel` |
| **LR-6** | Terminals v2 (E1) | M | LR-1, LR-3 | `TerminalsScreen.tsx`, `SessionTabs.tsx`, `PaneGrid.tsx`, `TerminalPane.tsx`, `terminals.css` |
| **LR-I1** | i18n các màn **chưa** được WP khác chạm (Overview, Environments, Files, Settings, Notifications còn lại, Workflows chi tiết…) + lớp lỗi (F3) | **L** | LR-I0 | `screens/**`, `i18n/errors.ts` |
| **LR-7** | Cổng QA: ma trận `layout.spec.ts` + báo cáo UX tổng + cập nhật `STATUS.md` | S | tất cả | `e2e/layout.spec.ts`, `docs/ux-reviews/` |

**Thứ tự / song song**: `LR-0 → LR-1` (đường găng; sửa R1 ngay từ LR-1 làm hết lỗi "kéo dài trang") → song song `{LR-I0, LR-2}` → `LR-3` → song song `{LR-4a→4b→4c→4d, LR-5a→{5b→5c, 5d}, LR-6}` → `LR-I1` rải theo → `LR-7`. Hai đội FE có thể chia: đội A = LR-4*, đội B = LR-5*/LR-6, vì chỉ giao nhau ở DS (LR-1). **Giá trị sớm nhất**: LR-1 + LR-2 + LR-3 đã giải quyết ý (2), một phần (5); LR-5a–5c giải quyết (6).
Tổng ước lượng: ≈ 22–30 ngày-agent (S×2, M×9, L×5).

### Tiêu chí nghiệm thu đo được (kiểm bằng Playwright; mock dữ liệu "nặng" như 10.000 commit, 3.000 file, 1.000 dòng danh sách, diff 20.000 dòng)

| # | Tiêu chí | Cách đo |
|---|---|---|
| AC-1 | **Không cuộn toàn trang** ở 13 route × {1280×720, 1024×768, 768×1024} × Bảng dưới {đóng, mặc định, tối đa}: `documentElement.scrollHeight ≤ innerHeight`; không có cặp tổ tiên–hậu duệ cùng `overflow-y:auto` đang tràn trong PageBody | `page.evaluate` duyệt DOM |
| AC-2 | 1280×720, Bảng dưới mặc định: PageBody ≥ **400px** (tray đóng), ≥ **360px** (tray mở); Bảng dưới tối đa: PageBody ≥ **300px**; Bảng dưới luôn nằm trong viewport (`boundingBox.bottom ≤ 696`) | `boundingBox()` |
| AC-3 | Danh sách 1.000 mục, pageSize 100, bảng: số `tr` ≤ **110** (≤ **70** khi virtual); phân trang nằm trong vùng nhìn thấy mà không cuộn trang; Tray đóng làm tăng vùng danh sách ≥ **70px** so với baseline LR-0 (Projects) | đếm DOM + so baseline.json |
| AC-4 | ListView tầng: với mỗi bảng C2, ở mỗi cỡ chỉ các trường `minTier ≤ cỡ` có trong DOM (assert theo `data-field`); Nhỏ ≤ 4 trường hiển thị/mục | `locator('[data-field]')` |
| AC-5 | Cột: ẩn cột + đổi thứ tự bằng bàn phím → reload giữ nguyên (`dwp.list.<key>.cols.v1`); `Đặt lại` khôi phục | Playwright + localStorage |
| AC-6 | Git danh sách 10.000 commit: số `[role=row]` trong DOM ≤ **60**; cuộn tới đáy nạp trang kế; chọn commit ⇒ danh sách file nhìn thấy **không cần cuộn** và ≥ 1 file được chọn trong ≤ 500ms (mock) | đếm DOM + `toBeVisible` |
| AC-7 | Changes 3.000 file: hàng file trong DOM ≤ **60** (kể cả header nhóm); diff 20.000 dòng: dòng diff trong DOM ≤ **120**; thân diff ≥ **320px** (Bảng dưới mặc định), ≥ **540px** (đóng), ≥ **640px** (Focus); thu pane Files → rộng diff ≥ **900px** @1280 | `boundingBox()` + đếm |
| AC-8 | Terminal: `.dwp-terminal-host` cao ≥ **560px** (không Bảng dưới), ≥ **360px** (Bảng dưới mặc định), ≥ **660px** (Focus) @1280×720; không clamp/`min-height:160px` | `boundingBox()` |
| AC-9 | Focus: bật bằng `Ctrl+Shift+F` ⇒ sidebar/topbar/statusbar/panel `not.toBeVisible`, vùng chính ≥ 98% viewport; `Esc` thoát (ngoài xterm/dialog); trong xterm Esc không thoát nhưng pill/chord thoát; trạng thái giữ qua reload ở Terminals/Repository. Fullscreen: `requestFullscreen` được gọi (spy; headless có thể từ chối) và `fullscreenchange` đồng bộ UI | Playwright + spy |
| AC-10 | Responsive Git: @1280 3 pane; @1024 2 pane; @768 1 pane + nút Quay lại (cả khi có Bảng dưới) | đếm pane + `boundingBox` |
| AC-11 | i18n: xem F4; đổi ngôn ngữ cập nhật `html[lang]`, antd (phân trang), `Intl` ngày/giờ; ratchet baseline giảm qua từng WP, về 0 ở LR-I1 | Playwright + script |
| AC-12 | Token: `layout-tokens.test.ts` = 0 px thô trong margin/padding/gap; không còn `dwp-project-panel`/`dwp-exec-panel`; ≤ 1 kiểu tab | unit test + grep |
| AC-13 | A11y: axe WCAG A/AA 0 critical/serious ở mọi trạng thái trên; điều hướng bàn phím đầy đủ cho TabStrip, danh sách ảo hóa (`aria-rowindex`), ColumnManager, Splitter (mũi tên đổi kích thước) | `@axe-core/playwright` (đã dùng trong e2e hiện có) |

**Cách chạy** (máy chậm → chạy theo tập con): `PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts layout.spec.ts -g "<màn>"`; dữ liệu nặng dựng bằng fixture trong `layout-support.ts` (mẫu theo `repos-support.ts`, `git-advanced-support.ts`); ma trận tham số hoá bằng `for … of` trong `describe` như `list-views.spec.ts`; mỗi WP chỉ chạy phần của mình + `foundation.spec.ts`; ảnh dark/light 1280/1024/768 lưu `docs/ux-reviews/assets/layout-redesign/`.

---

## H. Rủi ro và câu hỏi cần người dùng quyết

### Rủi ro
| Rủi ro | Giảm thiểu |
|---|---|
| LR-1 đổi nền móng, ảnh hưởng mọi màn → hồi quy thị giác | `kind="flow"` mặc định giữ cách đọc hiện tại (chỉ cuộn trong PageBody); chạy `foundation.spec.ts` + ảnh so sánh; bật từng route |
| E2E hiện có bám chữ tiếng Việt/DOM (nút "Bảng dưới", vai trò tab…) | Mặc định `vi`; đổi tên có kiểm soát, cập nhật spec cùng WP; alias `?tab=` |
| Ảo hóa + a11y/phím (hàng chưa mount) | Giữ `role=grid`, `aria-rowcount/rowindex`; cuộn theo `index × rowHeight`; test bàn phím AC-13 |
| Fullscreen/Esc xung đột (xterm, iOS Safari, portal) | `requestFullscreen` trên `documentElement`; Esc không áp dụng trong xterm/dialog; ẩn nút nếu `fullscreenEnabled=false` |
| Khối lượng chuỗi (3.700 dòng) và chất lượng bản dịch EN | Ratchet + "chạm màn nào chuyển màn đó"; kiểm kiểu biên dịch; glossary duyệt trước |
| Schema localStorage đổi (panel v1→v2, cột, layout) | Hàm migrate + giá trị mặc định khi parse lỗi (mẫu `readPanelPrefs`) |
| Container query/`Splitter` antd 6.7 chưa dùng trong repo | Spike 0,5 ngày trong LR-1; phương án dự phòng: CSS grid + ResizeObserver tự viết |

### Câu hỏi (mỗi câu có khuyến nghị)
1. **Ngôn ngữ mặc định & thuật ngữ**: mặc định `vi` (giữ hành vi/e2e), có `Theo hệ thống`; thuật ngữ Git/CLI giữ tiếng Anh ở bản Việt; nhãn điều hướng theo F2 ("Lượt chạy", "Kho Git"…). *Khuyến nghị: đồng ý; duyệt glossary ở LR-I0 trước khi dịch hàng loạt.*
2. **Dependency mới?** Không bắt buộc cái nào. Phương án có thể cân nhắc: `@tanstack/react-virtual` (ảo hóa), `@dnd-kit/*` (kéo cột). *Khuyến nghị: KHÔNG thêm; dùng `useWindowedList` tự viết (hàng cao cố định), nút ↑/↓ + kéo-thả HTML5; xem lại nếu cần ảo hóa hàng cao thay đổi.*
3. **Gộp tab Git 13 → 6** (Lịch sử+Đồ thị; Nhánh+Remote+Tag; Thao tác+Reflog+Nguy hiểm vào "Nâng cao"; Đồng bộ thành nút/Drawer ở header). *Khuyến nghị: đồng ý; giữ alias `?tab=` cũ; "Nguy hiểm" vẫn có ConfirmDialog nêu hệ quả.*
4. **Mặc định Tray công cụ danh sách & Focus**: Tray mở (1 hàng) ở ≥1280px, đóng dưới đó; Focus chỉ nhớ ở Terminals và Repository. *Khuyến nghị: đồng ý; người dùng đổi được và nhớ theo màn.*
5. **Phím tắt**: Focus `Ctrl+Shift+F`, Fullscreen `Ctrl+Shift+Enter`, tray `Ctrl+Shift+L`, `/` tìm trong danh sách (gán lại được qua UI profile); có thể đụng phím của OS/trình duyệt/xterm. *Khuyến nghị: dùng bộ này, kiểm tra trên Ubuntu + Windows ở LR-3 và đổi nếu xung đột.*

### Phụ thuộc/đề xuất backend (không chặn, ngoài phạm vi UI/UX Owner)
- `stats {files,additions,deletions}` cho từng commit trong `GitGraphCommit` (chip trên hàng commit).
- Mã lỗi ổn định cho mọi lỗi hiển thị (F3); `language` là khoá hợp lệ của UI profile settings (hiện đã giữ khoá lạ).

### Ngoài phạm vi
Dock Bảng dưới sang phải/trái; đổi rộng cột bảng; diff hai cột (làm ở LR-5b nếu còn ngân sách); thêm ngôn ngữ thứ 3; ảo hóa lưới thẻ.
