# 06 — Component Inventory & Specs

> Quy tắc (08 §1, ui-ux-owner rule 2): dùng **antd nguyên bản** trừ khi có lý do; chỉ **bọc** (thin wrapper) để áp mặc định/kiểm soát API; chỉ **tự dựng** khi antd không có. Mọi component dùng chung nằm ở `apps/web/src/design-system/**`, có spec như dưới, có mục trong `/_ds` (gallery: mọi variant × state × dark/light × compact/comfortable). Màn hình (FE feature agent) **chỉ** import từ `design-system`, không import trực tiếp thư viện ngoài (xterm, xyflow…).
> Ký hiệu: **N** = antd nguyên bản · **W** = wrapper mỏng quanh antd · **C** = tự dựng (compose antd + token) · **X** = bọc thư viện ngoài (đọc token).

## 1. Tổng quan phân loại

### 1.1 Dùng nguyên bản (N) — không viết lại, không bọc
Layout (`Layout`, `Splitter`), `Menu`, `Breadcrumb`, `Tabs`, `Table` (virtual), `Tree`, `Form`/`Form.Item`, `Input`, `Input.Search`, `Input.TextArea`, `InputNumber`, `Select`, `Checkbox`, `Radio`, `Switch`, `Slider`, `Segmented`, `Dropdown` (cả context menu), `Tooltip`, `Popover`, `Popconfirm`, `Drawer`, `Modal` (+ `Modal.confirm` qua wrapper), `Notification`/`Message` (qua wrapper), `Alert`, `Empty`, `Result`, `Skeleton`, `Statistic`, `Descriptions`, `Steps`, `Timeline`, `Badge`, `Progress`, `Collapse`, `Divider`, `Space`, `Upload`, `Tour` (onboarding UX-7), `Typography`, `ConfigProvider`/`App`.
Quy ước dùng: `size="small"` mặc định trong form/toolbar/bảng; `variant` phẳng; Card chỉ cho `ProjectCard`.

### 1.2 Bảng component dùng chung
| Component | Loại | Dựa trên | Dùng ở màn | Ưu tiên (UX-1) |
|---|---|---|---|---|
| `AppShell` (Header/Sider/Main/BottomPanel/StatusBar) | C | Layout, Splitter, Menu, Tabs | tất cả | P0 |
| `PageHeader` | C | Space, Dropdown | tất cả | P0 |
| `StatusTag` (+ `StatusDot`) | C | Tag | tất cả | P0 |
| `Chip` family: `ProjectChip`, `PortChip`, `PidChip`, `BranchChip`, `ExecChip` | C | Tag, Tooltip | 1,2,3,5,7,8,11 | P0 |
| `KeyHint` | C | Typography | palette, tooltip, nút | P0 |
| `ConfirmDialog` / `confirmDanger()` | W | Modal | 2,7,8,9,10,11 | P0 |
| `EmptyState`, `ErrorState`, `TableSkeleton`, `CardSkeleton` | W | Empty, Result, Skeleton | tất cả | P0 |
| `useDwpToast` (undo/ retry toast) | W | App.useApp notification/message | tất cả | P0 |
| `CommandPalette` | C | Modal, Input, List (virtual), Typography | toàn cục | P0 |
| `ConnectionIndicator` (status bar) | C | Badge, Tooltip | shell | P0 |
| `ProjectCard` | C | Card, Button, Dropdown | 2 | P1 |
| `SecretField` | C | Input, Button, Tooltip | 4,10 | P1 |
| `CommandPreview` | C | Typography.Text code, Button | 4,5 | P1 |
| `OutputViewer` | C | virtual list tự dựng + Input, Segmented | 5,12 + bottom panel | P1 |
| `TerminalPane` | X | xterm.js (+WebGL/fit/search addons) | 6 + bottom panel | P1 |
| `ResourceMeter` / `Sparkline` | X | ECharts (token) + Statistic | 1,7 | P2 |
| `DepGraph` | X | @xyflow/react (read-only) | 11 | P2 |
| `WorkflowCanvas` | X | @xyflow/react (editable) | 12 | P2 |
| `DiffViewer` | X | CodeMirror 6 merge | 9,13 (files) | P2 |
| `CodeEditor` | X | CodeMirror 6 | 3 (Files), 10 | P2 |
| `ShortcutCheatSheet` | C | Modal, Table | toàn cục (`?`) | P2 |
| `FilterBar` | C | Input.Search, Select, Tag, Segmented | 2,5,7,8 | P1 |
| `SplitLayout` | W | Splitter + persist size (UI profile) | 5,6,9,10,11 | P1 |
| `ThemeToggle` / `DensityToggle` | W | Segmented | header, 13 | P0 |

---
## 2. Spec chi tiết

Mỗi mục: **Mục đích · Props · States · Variants · A11y · Ghi chú**. Kiểu TypeScript là minh họa.

### 2.1 `StatusTag` (+ `StatusDot`)
- **Mục đích:** hiển thị state Execution/Process/Service thống nhất ở mọi nơi (08 §2.2). Màu/icon lấy từ `statusTokens` (05 §2.3), **không** nhận prop `color`.
- **Props:** `kind: 'execution'|'process'|'service'` · `state: string (union theo kind)` · `size?: 'sm'|'md'` (mặc định sm, 20px/24px) · `variant?: 'tag'|'dot'|'icon'` (tag = icon+nhãn+nền tint; dot = chấm+nhãn không nền; icon = chỉ icon + tooltip nhãn) · `label?: ReactNode` (ghi đè nhãn, mặc định i18n) · `detail?: string` (vd. `exit 1`, `12m`, hiển thị sau nhãn, mono) · `onClick?` (→ điều hướng owner screen) · `pulse?: boolean` (mặc định theo state) .
- **States:** mỗi state của 3 kind (Execution 8, Process 8, Service 6); `loading` (skeleton chip); `unknown` (fallback neutral + tooltip “Trạng thái chưa biết: x”).
- **Variants:** tag / dot / icon; sm / md.
- **A11y:** `role="status"` chỉ khi nằm trong vùng live; mặc định là `span` với `aria-label="Trạng thái: Đang chạy"`; icon `aria-hidden`; Running pulse tắt khi `prefers-reduced-motion` (dot tĩnh); nếu `onClick` → `button`/link có focus ring. Contrast đã đo (05 Phụ lục).
- **Ghi chú:** chuyển state có transition 150ms (màu); Running pulse dùng class CSS, không JS timer.

### 2.2 `SecretField`
- **Mục đích:** hiển thị/nhập giá trị bí mật: mask mặc định, reveal có thời hạn, copy không lộ (FR-07, NFR-01).
- **Props:** `value: string | SecretRef` · `onChange?` · `mode?: 'view'|'edit'` · `revealTimeoutMs?: number` (mặc định 10000, tự ẩn) · `allowCopy?: boolean` (mặc định true; cần reveal hoặc quyền) · `required?: boolean` · `source?: string` (hiển thị “← base”) · `placeholder?` · `status?: 'default'|'error'|'warning'` · `disabled?`.
- **States:** masked (`••••••••`, độ dài cố định không phản ánh độ dài thật) · revealed (đếm ngược vòng nhỏ) · empty/required-missing (`⚠ chưa đặt` + nút Đặt) · editing · error (validate) · disabled (kèm lý do) · loading (skeleton).
- **Variants:** inline-trong-bảng (24px, `size=small`) / trong Form (28px).
- **A11y:** nút reveal `aria-pressed` + `aria-label="Hiện giá trị DB_URL"`; giá trị masked **không** có trong DOM text (render `•` từ độ dài cố định; giá trị thật chỉ nằm trong state khi reveal); `aria-live=polite` thông báo “Đã hiện, tự ẩn sau 10 giây”/“Đã ẩn”; copy → toast “Đã sao chép (xóa clipboard sau 30s?)” (tùy chọn, mở: xem câu hỏi mở).
- **Ghi chú:** không log/không đưa vào URL/telemetry; export mặc định bỏ giá trị.

### 2.3 `CommandPalette`
- **Mục đích:** `Ctrl/⌘+K` — điều hướng + chạy hành động bằng bàn phím (J1, S7).
- **Props:** `open` · `onClose` · `providers: CommandProvider[]` (mỗi provider: `id`, `prefix?`, `search(query, ctx)`, `group`) · `context: { route, projectId?, workspaceId? }` · `recent: string[]`.
- **Item:** `{ id, title, subtitle?, icon, group, keywords[], shortcut?, danger?, run(ctx, {background}) }`.
- **States:** closed · open-idle (gần đây + gợi ý theo context) · typing (debounce 50ms, fuzzy, đánh dấu ký tự khớp) · loading (provider async: skeleton dòng, không chặn dòng sync) · empty (“Không có kết quả cho ‘xyz’” + gợi ý tiền tố `>` `#` `@` `:`) · error (provider lỗi: dòng nhóm mờ “Không tải được Projects · Thử lại”) · confirm (item danger → mở ConfirmDialog, **không** chạy ngầm).
- **Variants:** mode theo tiền tố (`>` lệnh, `#` project, `@` workspace, `:` port/process, `/` file, `?` trợ giúp).
- **A11y:** pattern combobox/listbox: `role="dialog"` + `role="combobox"` (input) + `role="listbox"`/`option`, `aria-activedescendant`, `aria-expanded`, `aria-label`; focus trap + trả focus về phần tử trước; `Esc` đóng; kết quả đếm đọc qua `aria-live=polite` (“5 kết quả”); không dùng chỉ màu để đánh dấu danger (icon + nhãn “Nguy hiểm”).
- **Ghi chú:** danh sách ảo hóa (>200 mục); mở <100ms (P4) — mount sẵn, lazy providers; phím `Ctrl+Enter` chạy nền.

### 2.4 `OutputViewer`
- **Mục đích:** xem log execution: ANSI, search/regex, pause, autoscroll, wrap, download; 1M dòng không đơ (FR-03 AC2, NFR-02).
- **Props:** `source: OutputSource` (`executionId`, `fromSeq?`, live|historical) · `follow?: boolean` (autoscroll, mặc định true khi Running) · `wrap?: boolean` · `levelFilter?: 'all'|'stderr'|'warn+'|'error'` · `onFirstError?` · `initialLine?: number` (deep link `?line=`) · `height: number|'fill'` · `showToolbar?` · `retentionInfo?`.
- **Kiến trúc:** danh sách ảo hóa theo dòng (DOM ≤ ~200 hàng); buffer đuôi giới hạn; nhận batch (≤50ms) và render qua rAF; ANSI parse ở chunk hiển thị; search chạy ở worker/backend trả về chỉ số dòng; hàng mono 12–13px, gutter số dòng + marker.
- **States:** loading (progress thanh mảnh + “Đang tải output…”) · empty (execution chưa có output: “Chưa có output”) · streaming (follow bật, chỉ thị “+n dòng mới” khi cuộn lên) · paused (badge “Tạm dừng · +n dòng đệm”; không mất dữ liệu) · search (đếm `3/12`, ↑↓/F3, highlight) · search-empty · truncated (banner “Đã cắt N dòng đầu — Tải toàn bộ”) · error (mất WS: banner + Thử lại) · ended (dòng cuối “Kết thúc — exit 1 · 12.4s”).
- **Variants:** `compact` (trong bottom panel) / `full` (Execution Center); `node-log` (Workflow).
- **A11y:** `role="log"`, `aria-live="off"` (không đọc tự động từng dòng), `aria-label` có tên execution; toolbar đầy đủ phím tắt (`Ctrl+F`, `F3`, `Alt+↓/↑` lỗi tiếp/trước, `End`, `Space` pause); lỗi hiển thị **icon ✖ + màu** ở gutter; contrast ANSI (05 §9); có nút “Sao chép/Tải về” thay cho chọn ảo; focusable (`tabindex=0`) để dùng phím cuộn.
- **Ghi chú:** nền/viền/chọn lấy từ `useDwpToken()`; không dùng `dangerouslySetInnerHTML` (parse ANSI → span an toàn, chống XSS).

### 2.5 `TerminalPane`
- **Mục đích:** PTY thật (xterm.js), reconnect, resize, search (FR-03).
- **Props:** `sessionId` · `profileId?` · `active: boolean` · `theme: 'auto'|ThemeName` · `fontSize?` · `scrollback?` (10000) · `onTitle?` · `onExit?(code)` · `onStatus?(status)` · `searchOpen?`.
- **Status:** `connecting | connected | reconnecting(n) | disconnected | exited(code) | spawn-error(reason)`.
- **States/UI:** nền terminal luôn mount (tránh nháy); overlay theo status (connecting: con trỏ nhấp; reconnecting: dải đỉnh + nút “Thử lại ngay”; spawn-error: lỗi + chọn profile khác; exited: dòng `[Process exited code N]` + Khởi động lại/Đóng).
- **Variants:** `bottom-panel` (compact tabs) / `workspace` (split panes).
- **A11y:** xterm `screenReaderMode` bật theo Settings; tab `role=tab` + status trong `aria-label`; viền focus 2px khi active; **không bẫy focus** (có chord thoát `Ctrl+Shift+M` — mở: xác nhận khả thi trên xterm); các chord app dùng `Ctrl+Shift+…` để không xung đột shell; `Esc` luôn thuộc shell.
- **Ghi chú:** WebGL addon → fallback canvas; `minimumContrastRatio 4.5`; resize qua ResizeObserver + fit; theme đổi live (`term.options.theme`).

### 2.6 `DepGraph` (read-only) & `WorkflowCanvas` (editable)
- **DepGraph props:** `nodes: {id, label, state, port?, tier}[]` · `edges: {from, to}[]` · `layout?: 'dagre-lr'` · `selectedId?` · `onSelect` · `onOpen` · `highlightDeps?: boolean` · `height`.
- **WorkflowCanvas props (thêm):** `mode: 'edit'|'run'` · `onChange(graph)` · `validation: Issue[]` · `nodeTypes` (Action, Parallel, Condition, Delay, Script) · `minimap?`.
- **States:** loading (khung + 3 node xám) · empty (hướng dẫn kéo node) · error/invalid (viền đỏ node + cạnh gây vòng) · running (node state màu + pulse) · read-only · disabled (đang run: không sửa).
- **Variants:** compact node (tên + StatusDot) / detailed (tên + state + port + duration).
- **A11y:** luôn có **bản thay thế dạng bảng/outline** (Segmented Canvas|Outline); node focusable, `aria-label="api, Running, phụ thuộc db, redis"`; điều hướng Tab/Arrow giữa node; thao tác tạo cạnh có tương đương bàn phím (menu “Thêm phụ thuộc…”); màu trạng thái kèm icon.
- **Ghi chú:** màu node/cạnh/nền lưới từ token; `prefers-reduced-motion` tắt animation cạnh.

### 2.7 `DiffViewer`
- **Props:** `original`/`modified` (hoặc `patch`) · `mode: 'split'|'unified'` · `language?` · `readOnly` · `hunks?: {id, staged}[]` · `onStageHunk?` · `onDiscardHunk?` · `collapseUnchanged?`.
- **States:** loading · empty (“Không có thay đổi”) · binary (“File nhị phân — không hiển thị diff”) · too-large (“Diff quá lớn — Mở bằng IDE/Tải về”) · error · conflict (hiển thị marker, hành động 3 chiều — v1: chỉ highlight).
- **A11y:** `+/-` ký tự + màu; focus theo hunk (`]`/`[`); có “Bản text” (copy patch); contrast thêm/xóa: nền 12% màu + chữ gốc (đạt ≥4.5).

### 2.8 `ProjectCard`
- **Props:** `project` (id, name, stack, path, favorite) · `status` (state, since) · `git?` (branch, ahead, behind, dirty) · `ports: PortInfo[]` · `lastRun?` · `actions: { build?, run?, stop?, restart? }` (mỗi cái `{enabled, reason?}`) · `onAction(kind)` · `selected?` · `density?`.
- **States:** default · running (viền trái 2px success) · failed (viền trái error + dòng lỗi ngắn) · building (nút Build → loading/Stop) · disabled-action (tooltip lý do) · loading (skeleton cùng kích thước) · selected (checkbox cho bulk) · unavailable path (cảnh báo “Thư mục không tồn tại”).
- **Variants:** card (grid) / row (List table).
- **A11y:** `role=listitem`, `aria-label="my-api, Running, port 8080"`; roving tabindex trong lưới; các nút có `aria-label` kèm tên project; hover-only actions **không** được dùng (luôn hiện); Enter mở.

### 2.9 Chip family (`ProjectChip`, `PortChip`, `PidChip`, `BranchChip`, `ExecChip`)
- **Mục đích:** biểu diễn rút gọn thống nhất của đối tượng (02 §4.2) + link tới owner screen.
- **Props chung:** `size?: 'sm'|'md'` · `onClick?` · `copyable?` · `tooltip?`.
- **Riêng:** `PortChip { port, protocol?, state?: 'listening'|'conflict'|'waiting', url? }` (click = mở URL ↗, nút phụ copy; mono `tabular-nums`); `BranchChip { name, ahead, behind, dirty }`; `PidChip { pid, name? }`; `ProjectChip { id, name, stack }`; `ExecChip { id, action, state }`.
- **States:** default · hover · focus · conflict (PortChip: viền error + icon ⚠) · waiting (spinner nhỏ “chờ port…”) · disabled.
- **A11y:** là link/button thật; `aria-label` đầy đủ (“Port 8080, đang lắng nghe, mở trong tab mới”); icon + text, không chỉ màu.

### 2.10 `ConfirmDialog` / `confirmDanger()`
- **Mục đích:** xác nhận thao tác nguy hiểm, nêu **hệ quả cụ thể** (brief §6).
- **Props:** `title` · `consequences: string[] | ReactNode` (vd. “Sẽ dừng 3 process”, “Mất 7 thay đổi trong 4 file”) · `confirmLabel` (động từ cụ thể) · `severity: 'warning'|'danger'` · `typeToConfirm?: string` (gõ tên để bật nút) · `recoverable?: string` (mô tả cách khôi phục, vd. “Có stash tự động”) · `onConfirm: () => Promise<void>` (nút loading) · `onCancel`.
- **States:** idle · confirm-disabled (chưa gõ đúng) · submitting (nút loading, Esc bị khóa) · error (Alert trong dialog, giữ mở) · success (đóng + toast, có Undo nếu `recoverable`).
- **Quy tắc:** không lồng modal; chỉ 1 dialog tại một thời điểm; nút mặc định focus = **Hủy** (với danger).
- **A11y:** `role=alertdialog`, `aria-describedby` = consequences; focus trap; `Esc` hủy; nút danger kèm icon.

### 2.11 `EmptyState` / `ErrorState` / Skeleton set
- `EmptyState { icon?, title, description?, primaryAction?, secondaryAction?, size?: 'sm'|'md' }` — bọc `Empty` (icon 32px, không minh họa lớn).
- `ErrorState { error: AppError, onRetry?, onDetails?, compact? }` — bọc `Result`/`Alert`; hiển thị nguyên nhân + hành động; `error.code` mono + nút sao chép chi tiết.
- `TableSkeleton { rows, columns }`, `CardSkeleton { count }`, `FormSkeleton { fields }` — kích thước khớp layout thật (không nhảy).
- **A11y:** vùng loading `aria-busy="true"`; lỗi `role="alert"` (chỉ lỗi chặn); empty `role="status"`.

### 2.12 `useDwpToast`
- **API:** `toast.success(msg, {undo?: () => Promise<void>, timeout?: 3000|10000})`, `toast.error(msg, {action?: {label, onClick}})`, `toast.progress(id, ...)`, `toast.dismiss(id)`.
- Quy tắc: lỗi cần hành động → kèm action (“Xem lỗi”); gộp trùng lặp; tối đa 3 toast; vị trí top-right dưới header; **không** dùng toast cho lỗi cần đọc lâu (dùng inline).
- **A11y:** thành công `aria-live=polite`, lỗi `assertive`; không tự đóng khi hover/focus; Undo có phím `Ctrl+Z` (trong 10s).

### 2.13 `AppShell`, `PageHeader`, `ConnectionIndicator`, `BottomPanel`
- **AppShell props:** `routes`, `sidebarCollapsed` (state persist), `bottomPanel: { open, height, activeTab }`; slots: `headerExtra`, `statusBarItems`.
- **BottomPanel:** `Splitter` dọc; tabs Terminals/Output/Executions/Tasks; maximize/hide; nhớ kích thước (UI profile); `role="region" aria-label="Bottom panel"`.
- **PageHeader props:** `title` (h1 ≤20px) · `icon?` · `status?: StatusTagProps` · `primaryAction?` · `secondaryActions?` · `meta?: ReactNode` · `sticky?`. **Không có breadcrumb**: breadcrumb chỉ ở header của shell (`useBreadcrumb`, tên project/action thật, WP-F).
- **ConnectionIndicator:** `status: 'connected'|'reconnecting'|'resyncing'|'offline'`; tooltip chi tiết (lần thử, seq); `aria-live=polite` chỉ khi đổi trạng thái.
- **States chung:** offline banner (PageHeader) khi `offline`; skeleton shell khi bootstrapping.
- **A11y:** landmark chuẩn (02 §2), skip-link “Bỏ qua tới nội dung”, focus order header→sidebar→main→panel→status.

### 2.14 `KeyHint`, `CommandPreview`, `FilterBar`, `SplitLayout`
- `KeyHint { keys: string[] | 'mod+k' }` — render `Ctrl`/`⌘` theo OS, `<kbd>` mono, 11px; `aria-label` đọc đầy đủ (“Control K”). Dùng trong Tooltip nút, Palette, menu.
- `CommandPreview { cwd, command, args[], env?: ResolvedEnv[], warnings? }` — khối mono read-only, nút Copy, secret masked bằng SecretField; `aria-live=polite` debounce.
- `FilterBar { search, filters: FilterDef[], view?: Segmented, sort?, group?, chips (đang lọc), onClear }` — gom `Filter ▾` ở ≤1024px; đồng bộ query string.
- `SplitLayout { direction, defaultSize, min, persistKey }` — bọc `Splitter`, lưu theo UI profile; hỗ trợ phím mũi tên khi focus gutter.

---
## 3. Ma trận trạng thái bắt buộc cho component dữ liệu
| Component | default | hover | focus | active | disabled | loading | empty | error | selected |
|---|---|---|---|---|---|---|---|---|---|
| StatusTag | ✓ | – | ✓ (nếu click) | – | – | ✓ | – | ✓ (unknown) | – |
| SecretField | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – |
| ProjectCard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| OutputViewer | ✓ | – | ✓ | – | – | ✓ | ✓ | ✓ | ✓ (dòng) |
| TerminalPane | ✓ | – | ✓ | – | – | ✓ (connecting) | – | ✓ | – |
| CommandPalette | ✓ | ✓ | ✓ | ✓ | ✓ (item) | ✓ | ✓ | ✓ | ✓ (active) |
| DepGraph/Canvas | ✓ | ✓ | ✓ | ✓ | ✓ (read-only) | ✓ | ✓ | ✓ | ✓ |
| ConfirmDialog | ✓ | ✓ | ✓ | ✓ | ✓ (nút) | ✓ (submitting) | – | ✓ | – |
Trang `/_ds` hiển thị mỗi ô ✓ cho cả dark/light, compact/comfortable; có axe tự động trên trang này (Q2).

## 4. Trang `/_ds` (Design System Gallery)
Cấu trúc: sidebar mục lục (Foundations: Color, Typography, Spacing/Radius/Shadow, Motion, Status map, Terminal palette · Components: theo 1.2 · Patterns: Page templates, Empty/Error/Loading, Confirm patterns, Keyboard map) — header có ThemeToggle + DensityToggle + reduced-motion toggle. Mỗi component: bảng props (auto từ TS), canvas live, bảng states, ghi chú a11y, bảng contrast (đọc token thật). Chỉ build ở dev/`VITE_DS=1`.

## 5. Phụ thuộc mới cần duyệt (CLAUDE.md: không thêm dependency khi chưa hỏi)
| Gói | Mục đích | Bắt buộc? |
|---|---|---|
| `antd@6`, `@ant-design/icons` | DS | Có (08) |
| `@xterm/xterm` + addons (`fit`, `search`, `webgl`) | TerminalPane | Có (spec) |
| `@xyflow/react` (+ `dagre`/`elkjs` cho layout) | DepGraph/Workflow | Có (08) / layout lib: đề xuất `dagre` |
| `codemirror` 6 + `@codemirror/merge` | Diff/Editor | Có (08) |
| `echarts` (+ `echarts-for-react` tùy chọn) | Sparkline | Có (08); ưu tiên import module tree-shake |
| `@fontsource/inter`, `@fontsource/jetbrains-mono` | Typeface local | Đề xuất |
| `antd-style` | Style tùy biến theo token | Tùy chọn (08 đề cập) — hoặc CSS modules + `--ant-*` vars |
| Thư viện fuzzy (`fuse.js`/tự viết) | Palette | Đề xuất tự viết nhỏ (tránh dep) |
| `@axe-core/playwright` | a11y test | Có (QA) |
