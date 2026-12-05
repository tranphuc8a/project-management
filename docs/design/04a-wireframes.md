# 04a — Wireframes (màn 1–7)

> Tiếp theo: `04b-wireframes.md` (màn 8–13). Shell chung (header/sidebar/bottom panel/status bar) xem `02 §2`; wireframe dưới đây **chỉ vẽ vùng Main** trừ khi nói khác.

## 0. Quy ước chung (áp dụng mọi màn)

### Ký hiệu
`▣` icon · `●` status dot · `[ Nút ]` Button · `[____]` Input · `[▾]` Select/Dropdown · `( )/(•)` Radio · `[x]` Checkbox · `⟳` loading · `░░░` Skeleton · `⌨` KeyHint · `▌` selected/active · `⋯` Dropdown menu · `↗` mở ngoài.

### Responsive chuẩn (breakpoint antd: `lg` 992, `xl` 1200, nhưng DWP chốt theo viewport)
| Viewport | Sidebar | Bottom panel | Detail panel | Ghi chú |
|---|---|---|---|---|
| **1280** | Expanded 208px (mặc định) | Dock dưới, 30% cao | Splitter phải 40% | Layout đầy đủ như wireframe |
| **1024** | Collapsed 48px | Dock dưới, 35% | Splitter phải 40% hoặc chuyển xuống dưới | Bảng ẩn cột phụ (đánh dấu `◇`), toolbar gom filter vào `Filter ▾` |
| **768** | Drawer overlay (☰) | Full-width, mở dạng Drawer dưới 60% | Drawer toàn chiều rộng (ghi đè) | Không scroll ngang trang; bảng cuộn ngang trong vùng của nó; tối thiểu 1 cột chính + actions |

### Bộ trạng thái bắt buộc cho mỗi màn
| Trạng thái | Cách thể hiện (chuẩn chung, màn riêng ghi bổ sung) |
|---|---|
| Loading | `Skeleton` đúng hình dạng nội dung (row/card/graph), không spinner toàn trang; hành động: `Button loading` |
| Empty | `Empty` (icon nhỏ 32px + 1 câu + CTA chính) — không minh họa lớn |
| Error | `Result`/`Alert` inline: nguyên nhân + `[Thử lại]` + (nếu có) link tài liệu/log |
| Disabled | Tooltip nêu **lý do** (“Backend mất kết nối”, “Đang chạy”) |
| Success | Toast ngắn (3s) + cập nhật tại chỗ; hành động hoàn tác được thì có `Undo` |
| Offline/stale | Banner trên PageHeader “Mất kết nối backend — dữ liệu có thể cũ”, hành động ghi bị disabled |

### A11y chung
Landmark: `header`, `nav` (sidebar), `main`, `aside`(detail), `footer`(status). Một `h1` mỗi màn (PageHeader title). Focus ring 2px `colorPrimary` offset 1px. Tab order: header → sidebar → toolbar → content → detail → bottom panel. Bảng: `role=grid` khi có thao tác dòng, `aria-sort`, `aria-selected`; Tree: `role=tree` (antd Tree có sẵn). Status luôn có text/ `aria-label`, không chỉ màu. Mọi icon-only button có `aria-label` + Tooltip. `prefers-reduced-motion` tắt pulse/slide.

---
## 1. Overview  `/`
**Mục đích:** nhìn 5 giây biết hệ thống đang ổn không; JTBD J8.

```
┌ PageHeader: Overview                                  [Làm mới ⌨R] [Tùy chỉnh ▾] ┐
├ Stat row (6 ô compact, không Card: 1 Statistic/ô, ngăn border-right) ────────────┤
│ Projects 12 │ Running 3 ● │ Exec 2 đang chạy │ Procs 7 │ Ports 12 ⚠1 │ Failed 24h 2 │
├ CPU/RAM/Disk (ECharts sparkline 60s) ───────────────┬ Cảnh báo (feed) ─────────────┤
│ CPU 23% ▁▂▂▃▅▃▂▂   RAM 61% ▅▅▅▆▆▆▆▆   Disk 72% ▇▇▇ │ ⚠ Port 8080 conflict    10:02 │
│                                                     │ ✖ api build failed      09:58 │
│                                                     │ ✓ workspace shop ready  09:40 │
├ Failed gần đây (Table 5 dòng) ──────────────────────┼ Favorites (List) ────────────┤
│ ✖ api · build · exit 1 · 2m   [Xem lỗi] [Chạy lại]  │ ★ my-api   ● Running  :8080  │
│ ✖ web · test  · exit 2 · 1h   [Xem lỗi] [Chạy lại]  │ ★ web      ○ Stopped  [Run]  │
├ Recent executions (Table 8 dòng) ───────────────────┼ Workspaces đang chạy ────────┤
│ ● api run Running 12m · ✓ web build 8.1s …          │ shop  4/5 ● ▸ mở             │
└─────────────────────────────────────────────────────┴──────────────────────────────┘
```
**Component antd:** `Statistic`, `Table` (size small, không phân trang), `List`, `Tag`/`StatusTag`, `Badge`, `Dropdown`, `Skeleton`, `Empty`, `Alert`; ECharts (sparkline, đọc token). Không dùng `Card`; vùng phân tách bằng `border` + tiêu đề section 12px uppercase mờ.

**Trạng thái:**
| | |
|---|---|
| Loading | Stat row: 6 `Skeleton.Button` ngang; bảng: 5 hàng skeleton; sparkline placeholder phẳng |
| Empty | Chưa có project: panel giữa “Chưa có project nào” + `[Import project]` `[Tạo từ template]`; các widget khác ẩn |
| Error | Từng widget lỗi độc lập: ô nhỏ với “Không tải được · Thử lại”; không chặn widget khác |
| Stale | Banner offline; số liệu mờ 60% |

**Hành động chính / phím tắt:** Xem lỗi (`Enter` trên dòng Failed) → Flow 4 · Chạy lại · Run favorite · `R` làm mới · `g` rồi chữ chuyển màn.
**A11y:** mỗi widget `region` có `aria-labelledby`; sparkline có `aria-label` giá trị hiện tại + bảng giá trị ẩn (visually hidden); feed `aria-live=off` (không đọc spam).
**Responsive:** 1280: lưới 2 cột (8/4). 1024: 1 cột chính + feed xuống dưới, stat row còn 4 ô + “+2” overflow. 768: stat row cuộn ngang 2 hàng; bảng chỉ còn cột tên + StatusTag + action.

---
## 2. Project Explorer  `/projects`
**Mục đích:** tìm project, Build/Run/Stop ngay trên card (J1). Là nơi **duy nhất** dùng Card.

```
┌ PageHeader: Projects (12)                         [ Import ⌨Ctrl+I ] [ Tạo mới ▾ ] ┐
├ Toolbar: [🔍 Tìm… ⌨/ ] [Type ▾] [Tag ▾] [Status ▾] [Sort: Gần nhất ▾] [Group: – ▾]   │
│          Chips đang lọc: (type: node ✕) (running ✕)       Segmented [▦ Grid|≣ List]   │
├ ★ Pinned ─────────────────────────────────────────────────────────────────────────┤
│ ┌───────────────────────────┐ ┌───────────────────────────┐ ┌─────────────────────┐ │
│ │ ▣ my-api        ★  ⋯      │ │ ▣ web           ☆  ⋯      │ │ ▣ worker       ☆ ⋯  │ │
│ │ ● Running  12m            │ │ ○ Stopped                 │ │ ✖ Failed 2m         │ │
│ │ ⎇ feat/login  ↑2 ↓0  ●dirty│ │ ⎇ main  ✓ clean           │ │ ⎇ dev ↑0 ↓3         │ │
│ │ [:8080] [:9090]  last 12m │ │ —                 last 1h │ │ —            last 2m│ │
│ │ [Build] [■ Stop] [↻]  ⋯   │ │ [Build] [▶ Run]           │ │ [Build] [▶ Run]     │ │
│ └───────────────────────────┘ └───────────────────────────┘ └─────────────────────┘ │
├ Tất cả ───────────────────────────────────────────────────────────────────────────┤
│  … (lưới cards, auto-fill minmax(280px,1fr))                                       │
├ Footer: 12 project · 3 đang chạy ────────────────────────────────────────────────┤
```
List view = `Table` virtual: ▣ Tên · Status · Branch · Ports · Last run · Actions (Build/Run/Stop inline), chọn nhiều → bulk Stop/Build.

**Component antd:** `Card` (size small, **chỉ ở đây**), `Input.Search`, `Select`/`Dropdown` filter, `Tag` (chips), `Segmented`, `Table` (virtual), `Button` (size small, nhóm), `Tooltip`, `Dropdown` (⋯: Mở terminal, Mở IDE, Sửa, Xóa), `Badge`, `Popconfirm`/`Modal.confirm` (Xóa), `Empty`, `Skeleton`, `Drawer` (Import).
Card: tiêu đề 14px/600; hàng 2 StatusTag; hàng 3 BranchChip + dirty dot + ahead/behind; hàng 4 PortChip (mono) + last run; hàng 5 nút. Mật độ: padding 12, cao ≈ 132px. Card Running có viền trái 2px `colorSuccess`; Failed viền trái `colorError`.

**Trạng thái:**
| | |
|---|---|
| Loading | 6 card skeleton cùng kích thước (không nhảy layout) |
| Empty (0 project) | `Empty`: “Import thư mục dự án để bắt đầu” + `[Import project]` (primary) + gợi ý kéo-thả thư mục |
| Empty (lọc không ra) | “Không có project khớp” + `[Xóa bộ lọc]` |
| Error | `Result status=error` “Không tải được danh sách” + `[Thử lại]` + mã lỗi |
| Disabled | Nút Run disabled khi action thiếu config → tooltip “Chưa có action Run — Thiết lập” (link tới Action Config); Stop chỉ hiện khi Running |
| Success | Toast “Đã build my-api (12.4s)”; card cập nhật tại chỗ |

**Hành động / phím tắt:** `/` focus tìm kiếm · `Enter` mở project · `Ctrl+Shift+B` Build · `F5` Run · `Shift+F5` Stop (trên card đang focus/chọn) · `F` favorite · `Ctrl+I` import · `Del` xóa (confirm: “Xóa khỏi DWP. File trên đĩa không bị xóa.”). Mũi tên di chuyển lưới (roving tabindex).
**A11y:** lưới `role=list`, card `role=listitem` + `aria-label="my-api, Running"`; nhóm nút trong card là `role=group`; Segmented có aria. Tab tới card → nút bên trong theo thứ tự; Build/Run/Stop có `aria-label` có tên project.
**Responsive:** 1280: 3–4 cột. 1024: 2–3 cột, toolbar filter gom `Filter ▾`. 768: 1 cột, ⋯ gom Build/Run/Stop thành 1 nút chính + menu.

---
## 3. Project Detail  `/projects/:id/:tab`
**Mục đích:** một project: cấu hình action, lịch sử chạy, Git, Env, file, cài đặt.

```
┌ Breadcrumb: Projects › my-api ───────────────────────────────────────────────────┐
├ PageHeader: ▣ my-api  ● Running 12m  ⎇ feat/login ↑2   [:8080 ↗][:9090 ↗]          │
│             [ Build ] [■ Stop] [↻ Restart] [ >_ Terminal ] [ ⋯ ]   path: C:\dev\my-api 📋│
├ Tabs: Actions │ Executions │ Git │ Env │ Files │ Settings ───────────────────────┤
│ (Actions)                                                         [+ Thêm action] │
│ ┌ Table ─────────────────────────────────────────────────────────────────────────┐│
│ │ Tên      Loại   Lệnh (mono, rút gọn)            Env     Port  Cuối    Actions   ││
│ │ build    build  mvn -q package -DskipTests      dev     —     ✓ 12s   ▶ ⚙ ⋯      ││
│ │ run      run    java -jar target/app.jar        dev     8080  ● 12m   ■ ⚙ ⋯      ││
│ │ test     test   mvn test                        dev     —     ✖ 1h    ▶ ⚙ ⋯      ││
│ └────────────────────────────────────────────────────────────────────────────────┘│
│ Gợi ý từ detector (Alert info, đóng được): “Phát hiện Spring Boot — thêm action ‘docker’?” [Thêm]│
```
Tab **Executions**: bảng execution đã lọc theo project + OutputViewer panel phải (tái dùng màn 5). Tab **Git**: tóm tắt status + link tới Repository Manager (màn 9) kèm mini changes. Tab **Env**: profile đang dùng + bảng biến đã resolve (nguồn từng biến) + link màn 10. Tab **Files**: `Tree` + CodeMirror (đọc/sửa, backup trước khi ghi). Tab **Settings**: tên, đường dẫn, tag, icon, xóa project (vùng nguy hiểm cuối trang).

**Component antd:** `Breadcrumb`, `Tabs` (size small, `destroyInactiveTabPane` lazy), `Descriptions` (Settings), `Table`, `Tag`, `Button.Group`, `Dropdown`, `Alert`, `Tree`, `Splitter`, `Modal.confirm` (Xóa, typed confirm tên project), `Skeleton`, `Result`.

**Trạng thái:**
| | |
|---|---|
| Loading | Header skeleton + bảng 3 hàng skeleton; tab khác tải lazy với skeleton riêng |
| Empty | Tab Actions rỗng: “Chưa có action” + `[Chạy detector]` `[Tạo action]`; Executions rỗng: “Chưa chạy lần nào — `[Build]`” |
| Error | Project không tồn tại → `Result 404` “Project đã bị xóa hoặc di chuyển” + `[Về Projects]`; path biến mất → Alert warning “Thư mục không còn tồn tại” + `[Định vị lại]` |
| Disabled | Thiếu action → nút Run disabled có tooltip; Stop chỉ hiện khi Running |

**Hành động / phím tắt:** `1…6` chuyển tab (khi focus tab list) · `Ctrl+Shift+B/F5/Shift+F5/Ctrl+Shift+F5` · `Ctrl+Shift+T` terminal tại cwd · `E` sửa action (dòng chọn). Quick actions luôn cố định trên header (sticky).
**A11y:** `Tabs` ARIA sẵn; mỗi tab panel `aria-labelledby`; header là `h1` + `status`; bảng action: Enter mở cấu hình.
**Responsive:** 1280: header 1 hàng. 1024: PortChip/branch xuống hàng 2, bảng ẩn cột Env ◇. 768: Tabs cuộn ngang, quick actions → `Dropdown` + nút Run chính.

---
## 4. Action Config  `/projects/:id/actions/:aid`
**Mục đích:** cấu hình action đúng, có **preview lệnh** và resolve env trước khi lưu (phòng lỗi).

```
┌ Breadcrumb: Projects › my-api › Actions › run          [Hủy] [Lưu ⌨Ctrl+S] [Lưu & Chạy] ┐
├ Template: [Spring Boot run ▾]  (gợi ý từ detector)    Trạng thái: ● Đã lưu / ◌ Chưa lưu │
├ Form (cột trái 60%) ──────────────────────────┬ Preview (cột phải 40%, sticky) ─────────┤
│ Cơ bản                                        │ Lệnh sẽ chạy                              │
│  Tên*      [run____________]  Loại [run ▾]     │ ┌───────────────────────────────────────┐│
│  Lệnh*     [java___________]                    │ │ cwd: C:\dev\my-api                    ││
│  Args      [-jar target/app.jar] [+]            │ │ $ java -jar target/app.jar            ││
│  Cwd       [${project}______] [Browse]          │ │   --server.port=8080                  ││
│ Môi trường                                      │ └──────────────────────────── [Copy 📋]┘│
│  Profile   [dev ▾]  [Override biến… +2]         │ Env resolve (nguồn → giá trị)             │
│  Port      [8080__]  ✓ rảnh      [Kiểm tra]     │  PORT=8080         ← action override      │
│ Chạy                                            │  SPRING_PROFILES=dev ← profile dev        │
│  Mode ( )Foreground (•)Background  Timeout [0] s│  DB_URL=•••••• 👁   ← workspace           │
│  Pre [+ thêm]  Post [+ thêm]  Retry [0 ▾]       │ ⚠ 1 biến required chưa có: JWT_SECRET     │
│  Success: exit code [0]  hoặc log regex [____]  │ Kiểm tra                                  │
│  [x] Xác nhận trước khi chạy                    │  ✓ lệnh tồn tại trong PATH                │
│ ▸ Nâng cao (collapse)                           │  ✓ cwd tồn tại   ⚠ port 8080 bận (PID…)   │
└─────────────────────────────────────────────────┴───────────────────────────────────────────┘
```
**Component antd:** `Form` (layout vertical, size small, `Form.Item` validate realtime `validateTrigger=onChange`), `Input`, `Input.TextArea`, `Select`, `InputNumber`, `Radio.Group`, `Switch`, `Checkbox`, `Collapse`, `Tag` (args token), `Alert`, `Descriptions`/`Table` (env resolve), `Typography.Text code` (preview), `Button`, `Tooltip`, `Splitter` (form/preview), `Steps` (không dùng — một trang), `Prompt` chặn rời khi chưa lưu (`Modal.confirm`). SecretField cho biến secret trong preview.

**Trạng thái:**
| | |
|---|---|
| Loading | Form skeleton (6 dòng) + preview skeleton; nút Lưu disabled |
| Empty | “Action mới”: template picker (`Segmented`/`Select`) + form trống với placeholder gợi ý |
| Error | Lỗi từng trường inline (đỏ + text); lỗi lưu → `Alert` đầu form + giữ dữ liệu; lệnh không có trong PATH → warning (không chặn) |
| Disabled | `Lưu` disabled tới khi hợp lệ + dirty; tooltip liệt kê trường lỗi |
| Success | Toast “Đã lưu action run” + `[Chạy]`; trạng thái `● Đã lưu` |

**Phím tắt:** `Ctrl+S` lưu · `Ctrl+Enter` Lưu & Chạy · `Esc` hủy (hỏi nếu dirty) · `Alt+P` focus preview.
**A11y:** label liên kết `htmlFor`; lỗi `aria-describedby` + `role=alert` ngắn gọn; preview `aria-live=polite` (debounce 400ms); thứ tự tab theo thứ tự đọc; không dùng placeholder thay label.
**Responsive:** 1280: 2 cột. 1024: preview chuyển thành `Collapse` sticky đáy form. 768: 1 cột, preview là tab con “Preview” (`Segmented` Form|Preview).

---
## 5. Execution Center  `/executions` · `/executions/:id`
**Mục đích:** theo dõi/debug mọi execution (J4); Flow 4.

```
┌ PageHeader: Executions        Queue: 2 chờ · Chạy 3/6 slot            [Cancel all…]│
├ Toolbar: [State ▾ chips: Running Failed …] [Project ▾] [🔍] [Time ▾]  ⌨/            │
├ Splitter ───────────────────────────────────────┬ Chi tiết execution ─────────────┤
│ ▣  Trạng thái  Project   Action  Bắt đầu  Thời gian│ api · build   ✖ Failed  exit 1   │
│ ▌✖ Failed      api      build   2m trước  12.4s  │ ⏱ 12.4s  PID 4120  cwd C:\dev\api │
│  ● Running     web      run     12m       12m    │ $ mvn -q package   [Copy] [Env ▸] │
│  ✓ Succeeded   api      test    1h        45s    │ [↻ Chạy lại ▾] [Hủy] [Download]   │
│  ◌ Queued      db       run     —         —      │ Tabs: Output │ Env snapshot │ Info │
│  ⊘ Cancelled   web      build   3h        3.2s   │ ┌ OutputViewer ──────────────────┐│
│  ⏱ TimedOut    api      run     5h        60s    │ │ [🔍 Ctrl+F] [.*][Aa] 3/12 ↑↓   ││
│  (virtual table, sort, multi-select)             │ │ [Tất cả|stderr] [⏸][⤓ cuối][⏎] ││
│                                                  │ │ 00012 [INFO] Compiling…         ││
│                                                  │ │ 00203 [ERROR] cannot find symbol││
│                                                  │ │ ▌▌ ← lỗi đầu tiên (gutter đỏ)  ││
│                                                  │ └─────────────────────────────────┘│
└──────────────────────────────────────────────────┴────────────────────────────────────┘
```
**Component antd:** `Table` (virtual, `rowSelection`, sortable), `Splitter`, `Tabs`, `Segmented`, `Select`, `Input.Search`, `Descriptions`, `Dropdown.Button` (Chạy lại: giữ cấu hình / với override), `Popconfirm`/`Modal.confirm` (Cancel all), `Tag`/`StatusTag`, `Timeline` (info: state transitions), `Statistic` (duration), `Progress` (queue), `Alert`; **OutputViewer** (tự dựng, danh sách ảo hóa, xem `06`).

**Trạng thái:**
| | |
|---|---|
| Loading | Bảng 8 hàng skeleton; panel phải skeleton; OutputViewer “Đang tải output…” với thanh progress |
| Empty | Bảng rỗng: “Chưa có execution” + `[Đi tới Projects]`; chưa chọn: panel phải “Chọn một execution để xem output” |
| Empty (search) | “Không có dòng khớp ‘xyz’” + gợi ý bỏ regex |
| Error | Lỗi tải bảng: `Result` + Retry; output lỗi: banner trong viewer “Không tải được output (WS mất)” + `[Thử lại]`; output bị cắt retention: banner thông tin + `[Tải toàn bộ]` |
| Running | Output live, autoscroll bật, nút `⏸` (pause đệm nền), chỉ thị “+n dòng mới” khi cuộn lên |
| Disabled | Cancel disabled khi đã kết thúc; Re-run disabled khi action bị xóa (tooltip) |

**Hành động / phím tắt:** `Enter` mở · `Ctrl+F` search trong viewer · `F3`/`Shift+F3` kết quả tiếp/trước · `Alt+↓/↑` lỗi tiếp/trước · `End` về cuối · `Space` pause/resume (khi focus viewer) · `Ctrl+R` re-run · `Ctrl+.` cancel · `Ctrl+Shift+C` copy dòng/chọn · `Esc` đóng search.
**A11y:** bảng `grid`; viewer `role=log` + `aria-live=off` (không đọc từng dòng) và nút “Đọc dòng lỗi” tùy chọn; highlight lỗi dùng màu + icon `✖` ở gutter; contrast ANSI đạt AA (xem `05`). Splitter có thể thao tác bàn phím (mũi tên).
**Responsive:** 1280: 2 pane ngang 55/45. 1024: 2 pane dọc (bảng trên, chi tiết dưới) hoặc detail là Drawer. 768: danh sách toàn màn, chi tiết mở Drawer toàn chiều rộng; toolbar còn `Filter ▾` + search.

---
## 6. Terminal Workspace  `/terminals`
**Mục đích:** terminal PTY thật đa tab/split, reconnect, search (J5). Cùng nguồn session với Bottom Panel › Terminals.

```
┌ PageHeader: Terminals       [+ Mới ▾ (profile picker)  ⌨Ctrl+Shift+T] [Split ⌨Ctrl+\] [⚙]┐
├ Tabs: [● pwsh · my-api ✕] [● bash · WSL ✕] [⟳ ssh · prod (reconnecting…) ✕] [+]          ┤
├ Splitter ──────────────────────────────┬────────────────────────────────────────────────┤
│ pwsh · C:\dev\my-api            [⌕][⋯] │ bash · ~/proj                          [⌕][⋯] │
│ PS C:\dev\my-api> npm run dev          │ $ htop                                          │
│ > vite …                                │  (xterm.js — theme từ token)                    │
│ ▌                                       │                                                 │
├ Search bar (khi Ctrl+F): [____] [.*][Aa] 2/9 ↑↓ ✕                                         │
└────────────────────────────────────────────────────────────────────────────────────────┘
Profile picker (Dropdown): ● PowerShell  ● Git Bash  ● WSL Ubuntu  ○ pwsh (unavailable: chưa cài ⓘ)  ○ Docker exec…  [Quản lý profile…]
```
**Component antd:** `Tabs` (editable-card, kéo sắp xếp), `Splitter` (nested), `Dropdown` (profile picker, ⋯ menu: đổi tên, theme, clear, đóng), `Input` (search bar), `Tooltip`, `Badge` (trạng thái tab), `Modal`/`Input` inline (đổi tên), `Result`/`Empty`; **TerminalPane** (xterm.js, WebGL→canvas, đọc token qua `theme.useToken()`).

**Trạng thái:**
| | |
|---|---|
| Loading | Pane: nền terminal + “Đang kết nối…” (con trỏ nhấp nháy giả), không skeleton khối |
| Empty | Chưa có tab: “Chưa có terminal” + `[Mở terminal]` (profile mặc định) + danh sách profile |
| Error | Spawn fail (`ENOENT`): overlay trong pane “Không chạy được `pwsh`: chưa cài” + `[Chọn profile khác]` `[Xem log]`; mất kết nối → pane mờ + thanh `⟳ Đang kết nối lại… (lần 3)` + `[Thử lại ngay]`; process thoát → dòng `[Process exited code 0]` + `[Khởi động lại] [Đóng]` |
| Disabled | Profile unavailable disabled + lý do tooltip |
| Reconnected | Thanh nhỏ xanh “Đã kết nối lại — đồng bộ output” biến mất sau 2s |

**Hành động / phím tắt:** `Ctrl+Shift+T` mới · `Ctrl+Shift+W` đóng · `Ctrl+\` split ngang · `Ctrl+Shift+\` split dọc · `Alt+←→↑↓` chuyển pane · `Ctrl+Tab` tab kế · `Ctrl+F` search · `Ctrl+Shift+C/V` copy/paste · `Ctrl+L` clear (shell). **Bên trong terminal** các phím còn lại chuyển cho shell; `Esc` không bị app bắt. Phím tắt app thoát khỏi terminal bằng `Ctrl+Shift+…` hoặc `Ctrl+K`... (palette bị shell chiếm nên dùng `Ctrl+Shift+P` khi terminal focus; cấu hình được).
**A11y:** xterm `screenReaderMode` tùy chọn (Settings); tab `role=tab`, trạng thái trong `aria-label` (“bash WSL, connected”); focus indicator rõ khi terminal active (viền 2px primary); không bẫy focus: `Ctrl+Shift+M` (đề xuất) thoát khỏi terminal sang toolbar.
**Responsive:** 1280: split được 2–3 pane. 1024: tối đa 2 pane. 768: 1 pane/lần, split chuyển thành tab; toolbar rút gọn.

---
## 7. Process Manager  `/processes`
**Mục đích:** xem/dừng process do DWP quản lý, phát hiện orphan (FR-04).

```
┌ PageHeader: Processes (7 managed)             [Làm mới] [Stop all… ] [Hiển thị: Cây|Phẳng]┐
├ ⚠ Banner orphan: 2 process còn chạy sau khi backend khởi động lại   [Adopt lại] [Kill…] [✕]┤
├ Toolbar: [🔍 pid/tên/project] [Project ▾] [State ▾] [x] Chỉ managed                         │
├ Table (tree-table khi 'Cây') ─────────────────────────────────────────────────────────┤
│ PID    Tên/Lệnh              Project  Execution  CPU    RAM     Uptime  State   Actions │
│ ▾4120  java -jar app.jar     my-api   #1042      12% ▂  480MB   12m     ● Run   ■ ↻ ⋯   │
│   ▸4188 node watcher.js      my-api   #1042       1%    90MB    12m     ● Run   ■ ⋯     │
│ ▸5011  vite                  web      #1041       3%    210MB   40m     ● Run   ■ ↻ ⋯   │
│ 6020 ⚠ python worker.py      —        —           0%    35MB    2h      ⚠ Orphan [Adopt][Kill]│
├ Footer: 7 process · CPU tổng 23% · RAM 1.2GB                                              ┤
```
Chi tiết (Drawer phải, mở khi chọn dòng): lệnh đầy đủ, cwd, env snapshot (secret masked), ports lắng nghe (PortChip), cây con, lịch sử CPU/RAM (ECharts nhỏ), nút Stop/Restart/Kill.

**Component antd:** `Table` (tree data expandable, virtual), `Badge`/`StatusTag`, `Alert` (banner orphan, `closable`), `Drawer`, `Dropdown`, `Popconfirm`/`Modal.confirm` (Kill: nêu số process con, “Process này **không** do DWP quản lý” nếu ngoài), `Segmented` (Cây|Phẳng), `Input.Search`, `Statistic`, ECharts sparkline, `Tooltip`.

**Trạng thái:**
| | |
|---|---|
| Loading | Bảng skeleton 6 hàng; CPU/RAM hiện `—` |
| Empty | “Chưa có process nào đang được quản lý” + `[Chạy một action]` |
| Error | Không lấy được danh sách (quyền/OS) → `Alert error` + Retry; CPU/RAM không đọc được trên 1 process → `—` + tooltip “Không đủ quyền” |
| Disabled | Stop/Kill disabled với process không quản lý (trừ khi bật “Hiện ngoài quản lý” + typed confirm) |
| Success | Toast “Đã dừng 3 process (cây của my-api)” + dòng biến mất sau animation ngắn |

**Hành động / phím tắt:** `Del`/`Shift+F5` Stop (Chọn dòng) · `Ctrl+Shift+K` Kill (confirm) · `R` restart · `→/←` mở/đóng cây · `Enter` mở Drawer · `/` tìm kiếm.
**A11y:** `role=treegrid`, `aria-expanded`, `aria-level`; CPU hiển thị số + mini bar (không chỉ màu); banner orphan `role=alert`.
**Responsive:** 1280 đủ cột. 1024: ẩn Execution, Uptime ◇. 768: còn PID · Tên · State · Actions ⋯; chi tiết trong Drawer toàn chiều rộng.
