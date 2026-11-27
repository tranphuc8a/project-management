# 02 — Information Architecture

## 1. Sitemap
```mermaid
flowchart LR
  R["DWP"] --> OV["Overview /"]
  R --> PR["Projects /projects"]
  PR --> PD["Project Detail /projects/:id"]
  PD --> PDa["Actions"]
  PDa --> AC["Action Config /projects/:id/actions/:aid"]
  PD --> PDe["Executions"]
  PD --> PDg["Git"]
  PD --> PDv["Env"]
  PD --> PDf["Files"]
  PD --> PDs["Settings"]
  R --> WS["Workspaces /workspaces"]
  WS --> WSd["Workspace Detail /workspaces/:id"]
  R --> EX["Executions /executions"]
  EX --> EXd["Execution detail /executions/:id"]
  R --> TM["Terminals /terminals"]
  R --> PM["Processes /processes"]
  R --> PT["Ports /ports"]
  R --> RP["Repositories /repositories"]
  RP --> RPd["Repo detail /repositories/:id"]
  R --> EN["Environments /environments"]
  R --> WF["Workflows /workflows"]
  WF --> WFd["Workflow Builder /workflows/:id"]
  R --> ST["Settings /settings/*"]
  R --> DS["/_ds Design System Gallery - dev only"]
```

Nhóm trong sidebar (3 nhóm, ngăn bằng divider, không có header chữ ở trạng thái collapse):

| Nhóm | Mục | Lý do |
|---|---|---|
| Quan sát | Overview | Điểm vào, glanceable |
| Làm việc | Projects, Workspaces, Executions, Terminals | Vòng lặp chính build/run/debug |
| Hệ thống | Processes, Ports, Repositories, Environments, Workflows | Công cụ chuyên sâu |
| Cuối | Settings (ghim đáy sidebar) | Ít dùng |

Thứ tự theo tần suất dùng (từ nghiên cứu persona P1). Sidebar spec `05 §4` có 11 mục; giữ nguyên tập hợp, chỉ sắp thứ tự lại và gom nhóm.

## 2. App shell & điều hướng

```
┌ Header 40px ─────────────────────────────────────────────────────────────┐
│ ☰  [Workspace ▾]  Breadcrumb            [🔍 Tìm / lệnh  Ctrl+K]  🔔 ◐ 👤 │
├ Sidebar ┬ Main (route outlet, tự scroll) ───────────────────────────────┤
│ 48/208px│  PageHeader: tiêu đề(≤20px) · status · quick actions          │
│         │  Content                                                       │
│         ├ Bottom Panel (Splitter, 0–60% cao, nhớ kích thước) ────────────┤
│         │  Tabs: Terminals │ Output │ Executions │ Tasks   [⤢][▾]        │
├─────────┴─────────────────────────────────────────────────────────────────┤
│ Status bar 24px: ● backend  ⟳ ws  CPU 23%  RAM 61%  proc 7  ports 12 ▶2  │
└───────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Sidebar (antd `Layout.Sider` + `Menu` inline)
- Rộng 208px (expanded) / 48px (collapsed, chỉ icon + Tooltip). `Ctrl+B` toggle. `≤1024px` mặc định collapsed; `≤768px` thành Drawer overlay.
- Item cao 32px; active: nền `colorPrimaryBg` + thanh trái 2px `colorPrimary`; badge số: Executions (đang chạy), Ports (conflict, màu error), Processes (orphan, màu warning).
- Keyboard: `↑↓` di chuyển, `Enter` mở; phím chuyển nhanh `g` rồi chữ (chuỗi kiểu GitHub): `g o` Overview, `g p` Projects, `g w` Workspaces, `g e` Executions, `g t` Terminals, `g r` Repositories, `g n` Environments, `g s` Settings. (Đề xuất; gán lại được.)

### 2.2 Header (40px)
| Vùng | Nội dung |
|---|---|
| Trái | Nút ☰ (toggle sidebar), **Workspace switcher** (`Dropdown`: active workspace/UI profile; “Quản lý…”), Breadcrumb (antd `Breadcrumb`) |
| Giữa | **Global search trigger** (nhìn như Input, mở Command Palette) |
| Phải | Notification bell (`Badge` + Popover/Drawer lịch sử), Theme toggle (`Segmented` hoặc icon: system/dark/light), Profile (UI profile switcher) |

### 2.3 Bottom Panel (VS Code kiểu, `Splitter`)
- Tab: **Terminals** (PTY, nhiều tab/split), **Output** (log execution đang chọn/ pin), **Executions** (danh sách live compact), **Tasks** (queue + tác vụ nền: scan port, clone repo).
- `Ctrl+`` toggle; kéo để resize; double-click header để maximize; nhớ kích thước/ tab theo UI profile.
- Mọi tác vụ dài (clone, build, start all) nổi trong Tasks/Output thay vì modal.
- Màn Terminals (/terminals) là **bản mở rộng toàn trang** của cùng nguồn session (không nhân đôi session).

### 2.4 Status bar (24px)
- Trái: `● backend` (xanh/đỏ), `⟳ ws` (connected / reconnecting n s / resyncing seq), cảnh báo sync.
- Phải: CPU, RAM, proc, ports, exec đang chạy — mỗi mục click → đi route tương ứng; `ports` hiển thị conflict badge.
- Là vùng `role="status"`, `aria-live="polite"` chỉ cho thay đổi trạng thái kết nối (không đọc mỗi lần CPU đổi).

### 2.5 Command Palette (`Ctrl/⌘+K`)
Tự dựng từ `Modal` + `Input` + danh sách ảo hóa (xem `06`).
- **Tiền tố chế độ:** (không tiền tố) = tất cả; `>` lệnh; `#` project; `@` workspace; `:` port/process; `/` file; `?` trợ giúp.
- **Nhóm kết quả:** Gần đây · Hành động (Build/Run/Stop project hiện tại, Start workspace…) · Điều hướng · Project · Workspace · Execution gần đây · Cài đặt.
- Fuzzy match; hiển thị KeyHint bên phải; context-aware (project hiện tại ưu tiên “Build <name>”).
- Hành động nguy hiểm trong palette vẫn đi qua ConfirmDialog.
- Esc đóng; `↑↓` chọn; `Enter` chạy; `Ctrl+Enter` chạy trong nền (không điều hướng); `Tab` đổi chế độ.

### 2.6 Phím tắt toàn cục (từ `05 §5`, bổ sung)
| Phím | Hành động |
|---|---|
| `Ctrl/⌘+K` | Command Palette |
| `Ctrl+`` | Toggle bottom panel |
| `Ctrl+B` | Toggle sidebar |
| `Ctrl+Shift+B` | Build project hiện tại |
| `F5` / `Shift+F5` | Run / Stop |
| `Ctrl+Shift+T` | Terminal mới |
| `Ctrl+F` | Tìm trong terminal/output đang focus |
| `?` | Cheat sheet phím tắt |
| `g` + chữ | Chuyển màn (đề xuất mới) |
| `Ctrl+Shift+F5` | Restart (đề xuất mới) |
| `Esc` | Đóng overlay/palette/drawer trên cùng |
Quy tắc: phím một ký tự (`?`, `g…`) chỉ hoạt động khi focus **không** ở input/terminal. Terminal giữ `Ctrl+C/Ctrl+D` cho shell; chỉ bắt các chord có `Ctrl+Shift`/`Ctrl+`` ở mức app.

### 2.7 “Project hiện tại” (context)
Project hiện tại = project của route `/projects/:id` hoặc project được chọn/pin gần nhất; hiển thị ở Breadcrumb và dùng cho `F5`, `Ctrl+Shift+B`. Khi không có context rõ → phím tắt mở picker nhỏ thay vì chạy nhầm.

## 3. Route map

| Route | Màn hình (#) | Ghi chú |
|---|---|---|
| `/` | Overview (1) | |
| `/projects` | Project Explorer (2) | Query: `view` (grid hoặc list), `q`, `type`, `tag`, `status`, `sort`, `group` |
| `/projects/:id` | Project Detail (3) | redirect → `/projects/:id/actions` |
| `/projects/:id/:tab` | tab ∈ actions, executions, git, env, files, settings | Tab trong URL (deep link) |
| `/projects/:id/actions/new`, `/projects/:id/actions/:aid` | Action Config (4) | Drawer rộng trên ≥1280? Quyết định: **trang riêng** (form 2 cột + preview), quay lại bằng breadcrumb |
| `/executions` | Execution Center (5) | Query: `state=&project=` |
| `/executions/:id` | Execution Center, chọn sẵn execution | Panel chi tiết; query `?line=` (đi tới dòng) |
| `/terminals` | Terminal Workspace (6) | `?session=` |
| `/processes` | Process Manager (7) | |
| `/ports` | Port Manager (8) | `?check=8080` |
| `/repositories` | Repository Manager (9) | Danh sách repo + chọn |
| `/repositories/:id` (`?view=changes` (hoặc history, branches)) | Repository Manager (9) | |
| `/environments` | Environment Manager (10) | |
| `/environments/:profileId` | chọn profile; `?compare=:otherId` | |
| `/workspaces` | Workspace Manager (11) | |
| `/workspaces/:id` | Workspace Manager chi tiết | Đồ thị phụ thuộc + service table |
| `/workflows` | Workflow list (12) | |
| `/workflows/:id` | Workflow Builder (12) | `?run=:runId` xem lần chạy |
| `/settings/:section` | Settings (13) | section ∈ appearance, terminal, profiles, limits, retention, notifications, editors, backup |
| `/_ds` | Design System Gallery | Chỉ dev/ build flag; không nằm trong sidebar |
| `/auth`, `*` | Gate token phiên / 404 (`Result`) | |

Quy tắc URL: trạng thái có thể chia sẻ/refresh (tab, filter, selected id) nằm trong URL; trạng thái tạm (panel size, collapsed) nằm trong UI profile (persist).

## 4. Mô hình đối tượng & quan hệ hiển thị

```mermaid
erDiagram
  WORKSPACE ||--o{ WORKSPACE_MEMBER : groups
  PROJECT ||--o{ WORKSPACE_MEMBER : "in"
  PROJECT ||--o{ ACTION : has
  PROJECT ||--o| REPOSITORY : "linked to"
  PROJECT ||--o{ ENV_PROFILE : "scoped"
  WORKSPACE ||--o{ ENV_PROFILE : "shared"
  ACTION ||--o{ EXECUTION : spawns
  EXECUTION ||--o| PROCESS : "runs as"
  PROCESS ||--o{ PORT : listens
  EXECUTION ||--o{ OUTPUT_LINE : emits
  WORKFLOW ||--o{ WORKFLOW_RUN : runs
  WORKFLOW_RUN ||--o{ EXECUTION : "node = execution"
  TERMINAL_PROFILE ||--o{ TERMINAL_SESSION : "spawns"
  PROJECT ||--o{ TERMINAL_SESSION : "cwd"
  UI_PROFILE ||--o{ TERMINAL_PROFILE : prefers
```

### 4.1 Đối tượng → nơi hiển thị
| Đối tượng | Nguồn chính (owner screen) | Cũng hiển thị ở | Liên kết (deep link) |
|---|---|---|---|
| Project | Projects, Project Detail | Overview (favorites), Workspaces (member), Palette, header breadcrumb | tên project → `/projects/:id` ở mọi nơi |
| Action | Project Detail › Actions | Palette, card (Build/Run/Stop = action mặc định), Workflow node | → Action Config |
| Execution | Execution Center | Project Detail › Executions, Overview (recent/failed), Bottom panel, Workflow node, toast | StatusTag → `/executions/:id` |
| Process | Process Manager | Execution detail (PID, cây), Ports (cột Process), Project card | → `/processes?pid=` |
| Port | Port Manager | Project card (chips), Execution detail, Workspace service row, status bar | chip port → Open URL (↗) / `/ports?check=` |
| Terminal session | Terminal Workspace | Bottom panel › Terminals, Project Detail (nút “Mở terminal tại cwd”) | → `/terminals?session=` |
| Repository | Repository Manager | Project Detail › Git, card (branch, ahead/behind, dirty dot) | → `/repositories/:id` |
| Env profile | Environment Manager | Project Detail › Env, Action Config (profile chọn + resolve preview), Workspace | → `/environments/:id` |
| Workspace | Workspace Manager | Header switcher, Overview (active), Palette | → `/workspaces/:id` |
| Workflow / Run | Workflow Builder | Execution Center (execution thuộc run, nhãn “workflow”), Palette | → `/workflows/:id?run=` |
| Notification | Bell drawer | Toast, Overview feed, Settings (rule) | → đối tượng gây ra |

### 4.2 Quy tắc liên kết thống nhất
1. **Mọi tham chiếu đối tượng là link** đến owner screen (project name, port, PID, execution id, branch).
2. **Cùng 1 đối tượng, 1 cách hiển thị rút gọn** (“chip”): `ProjectChip` (icon stack + tên), `PortChip` (`:8080` mono, click mở/copy), `PidChip`, `BranchChip`, `StatusTag`. Chip = component dùng chung (xem 06).
3. **Quan hệ 1-nhiều dùng drill-down**: Project → Executions (lọc sẵn) thay vì nhân bản bảng.
4. **Execution là trục thời gian**: output, process, port, env snapshot đều gắn về Execution (env snapshot hiển thị trong Execution detail › “Env tại thời điểm chạy”, secret masked).
5. **Dữ liệu live vs lịch sử**: live (Process, Port, Terminal) có status bar/bảng realtime; lịch sử (Execution, Notification) có phân trang/virtual + retention.

## 5. Phân cấp thông tin trong mỗi màn (template chung)
```
PageHeader   : [Icon] Tiêu đề (16–20px)   [StatusTag]    ......  [Primary action] [⋯]
Toolbar      : [Search] [Filter chips] [Segmented view] ......  [Bulk actions khi chọn]
Content      : Table/Tree/Graph/Form (full-bleed, border mảnh, không Card)
Detail       : Drawer/Splitter phải (không modal)
Footer       : ghi chú đếm "n items · đã chọn k"
```
Mỗi màn có bốn trạng thái dữ liệu bắt buộc: **Loading** (Skeleton đúng layout) · **Empty** (giải thích + CTA) · **Error** (nguyên nhân + Retry) · **Partial/Offline** (banner “mất kết nối backend, dữ liệu có thể cũ”).

## 6. Breadcrumb & tiêu đề tab trình duyệt
- Breadcrumb: `Projects › my-api › Actions › build`. Tiêu đề tab: `my-api · Actions — DWP`; có chấm đỏ/ số khi có execution fail (favicon badge, tùy chọn).

## 7. Nhất quán thuật ngữ (glossary UI)
| Thuật ngữ UI | Không dùng |
|---|---|
| Project, Workspace, Action, Execution | Job, Task (trừ tab “Tasks” = tác vụ nền hệ thống), Run (khi nói đối tượng) |
| Build / Run / Stop / Restart | Start dùng cho **Workspace/Service** (“Start All”), Run cho **Action** |
| Process, Port | Service (chỉ dùng trong Workspace với nghĩa project đang chạy) |
| Env profile | Environment (khi chỉ profile), “Biến” cho variable |
| Kill (cưỡng bức), Stop (êm → kill nếu timeout) | Terminate |
