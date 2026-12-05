# 05 — UI/UX Design Specification

> **Cập nhật:** design system chính thức là **Ant Design 6**; token/component/quy trình UX & rubric nghiệm thu nằm ở `08-ux-governance.md` và **ưu tiên hơn** §2–3 bên dưới (các token màu ở đây là giá trị khởi đầu, nguồn sự thật là `theme.ts`). Màn hình, shell, phím tắt, luồng ở các mục còn lại vẫn hiệu lực.

## 1. Định hướng
"IDE × monitoring dashboard": dark-first (có light), mật độ thông tin cao, ít card, ít gradient, typography rõ. Tham chiếu cảm giác: VS Code (shell/bottom panel), Linear (độ gọn), Grafana (status). Sẽ dùng skills `ui-ux-pro-max`, `frontend-design`, `design-token`, `component-spec` khi vào Phase 1.

## 2. Design tokens (CSS variables, dark mặc định)
- **Màu nền:** `--bg-0 #0d1117` (app) · `--bg-1 #161b22` (panel) · `--bg-2 #1f2630` (hover/raised) · `--border #2d333b`.
- **Chữ:** `--fg-0 #e6edf3` · `--fg-1 #9da7b3` · `--fg-2 #6e7681`.
- **Accent:** `--accent #4c9aff`; **semantic:** success `#3fb950`, warn `#d29922`, danger `#f85149`, info `#58a6ff`, running `#2ea043 (pulse)`, queued `#8b949e`.
- **Typography:** UI `Inter` 13px base (scale 11/12/13/14/16/20); mono `JetBrains Mono`/`Cascadia Code` 12–13px. Heading tối đa 20px.
- **Spacing:** 4px grid (4,8,12,16,24). **Radius:** 4/6/8. **Shadow:** chỉ cho popover/dialog. **Control height:** 24 (compact) / 28 / 32.
- **Status badge:** dot + nhãn, màu theo state execution (chuẩn hóa dùng chung mọi module).
- **Icon:** lucide, 16px, stroke 1.5.

## 3. Component chuẩn (dùng chung, không tái tạo)
Button (primary/secondary/ghost/danger/icon), Input/Select/Combobox/Switch/Tag-input, Table (virtualized, sortable, row actions, selection), DataList, Tabs, SplitPane (resizable, nhớ kích thước), Dialog/ConfirmDialog (kiểu gõ tên để xác nhận cho thao tác nguy hiểm), Drawer, ContextMenu, Tooltip, Toast, EmptyState, ErrorState, Skeleton, StatusBadge, KeyHint, CommandPalette, SecretField (mask + reveal).

## 4. App shell
```
┌ Header: [workspace ▾] [🔍 global search ⌘K]            [🔔] [profile ▾] ┐
├ Sidebar ┬ Main content (module) ────────────────────────────────────────┤
│ (collapse│                                                               │
│  icons)  ├ Bottom panel (resizable/collapsible, tabs: Terminals | Output │
│          │  | Executions | Tasks; split panes)                           │
├──────────┴───────────────────────────────────────────────────────────────┤
│ Status bar: ● backend  CPU 23%  RAM 61%  proc 7  ports 12  exec 2        │
└──────────────────────────────────────────────────────────────────────────┘
```
Sidebar: Overview, Projects, Workspaces, Executions, Terminals, Processes, Ports, Repositories, Environments, Workflows, Settings. Trạng thái active rõ, badge số execution đang chạy.

## 5. Phím tắt
`Ctrl/⌘+K` palette · `Ctrl+`` toggle bottom panel · `Ctrl+B` sidebar · `Ctrl+Shift+B` build project hiện tại · `F5` run · `Shift+F5` stop · `Ctrl+Shift+T` terminal mới · `Ctrl+F` tìm trong terminal · `?` bảng phím tắt. Có thể gán lại theo UI profile.

## 6. Màn hình & luồng chính

| # | Màn hình | Mục đích / luồng |
|---|---|---|
| 1 | Overview | Hàng stat compact (projects, running, executions, procs, ports, CPU/RAM/disk sparkline) · Recent/Failed executions · Favorites · Active workspaces · feed cảnh báo |
| 2 | Project Explorer | Grid/List toggle, search, filter (type/tag/status), sort, group, favorite/pin. Card: tên, stack icon, branch, status dot, ports, last run, nút Build/Run/Stop **ngay trên card** |
| 3 | Project Detail | Tabs: Actions · Executions · Git · Env · Files · Settings; header có quick actions + status |
| 4 | Action Config | Form 2 cột + preview "lệnh sẽ chạy" + env resolve preview; validate realtime; template theo category; gợi ý từ detector |
| 5 | Execution Center | Bảng execution (filter state/project), queue, panel chi tiết với output viewer, Re-run/Cancel, duration |
| 6 | Terminal Workspace | Tabs + split panes, profile picker, đặt tên, reconnect indicator, search, theme |
| 7 | Process Manager | Bảng + cây process, CPU/RAM, stop/restart/kill, orphan banner |
| 8 | Port Manager | Bảng port ↔ process ↔ project, conflict badge, nút Open/Release, ô kiểm tra port |
| 9 | Repository Manager | Status, ahead/behind, branch graph, commit list, diff viewer (split/unified), stage/commit, hàng thao tác với confirm cho thao tác phá hủy |
| 10 | Environment Manager | Cây profile (kế thừa), bảng biến (secret mask), so sánh 2 profile, validate required, history |
| 11 | Workspace Manager | Danh sách + đồ thị phụ thuộc, nút Start/Stop/Restart/Build/Test All, trạng thái từng service, startup order |
| 12 | Workflow Builder | Canvas node (xyflow), palette node, inspector, chạy → node tô màu theo state + log từng node, template |
| 13 | Settings | Appearance/terminal theme, terminal profiles, UI profiles, limits, retention, notifications, external editors, backup |

## 7. Terminal & Output UX
xterm.js (WebGL renderer, fallback canvas), scrollback mặc định 10k (cấu hình), output viewer dùng danh sách ảo hóa + buffer cắt đuôi, ghi nhận timestamp/log-level highlight, pause = đệm nền không mất dữ liệu, search/regex qua addon, copy/download.

**Output của execution (FB-C, Pha 1):** `OutputViewer` dùng chung ở Project detail, `/executions/:id` và Bảng dưới. Hai chế độ **Text** (mặc định, đường truy cập chính, `role="log"`) và **Terminal** chỉ đọc (xterm lazy); lọc kênh/mức/chữ/regex, tìm (Ctrl+Shift+S), copy, Xóa màn hình phía client (có "Hiện lại"), wrap, tải; nút "Mở" cho web/Swagger/app (không tự mở, host ngoài localhost cần xác nhận). Chi tiết: `docs/design/14-project-terminal-output.md`, `docs/ux-reviews/execution-output.md`.

## 8. Trạng thái & phản hồi
Mọi list: Skeleton → Empty (CTA rõ) → Error (retry). Hành động bất đồng bộ: nút loading/disabled + toast kết quả. Nguy hiểm (kill, reset --hard, xóa): ConfirmDialog nêu rõ hệ quả.

## 9. Accessibility & Responsive
Contrast ≥ 4.5:1, focus ring rõ, điều hướng bàn phím đầy đủ, `aria-*` cho tabs/dialog/menu, tôn trọng `prefers-reduced-motion`. Layout tối ưu ≥1280px; thu gọn sidebar ở ≤1024px; chuyển sidebar thành Drawer ở ≤768px.

## 10. Quy trình UI QA mỗi màn hình
Checklist: hierarchy → usability → consistency → loading/empty/error → responsive → a11y → chạy luồng thật bằng Playwright + screenshot, sửa trước khi đóng.
