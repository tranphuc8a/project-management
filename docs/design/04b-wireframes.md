# 04b — Wireframes (màn 8–13)

> Quy ước ký hiệu, responsive chuẩn, bộ trạng thái bắt buộc, a11y chung: xem `04a-wireframes.md §0`. Phần dưới chỉ ghi khác biệt riêng từng màn.

---
## 8. Port Manager  `/ports`
**Mục đích:** thấy port ↔ process ↔ project, phát hiện/giải quyết conflict, kiểm tra port (J3, Flow 3).

```
┌ PageHeader: Ports (12 lắng nghe · 1 conflict)       [Quét lại ⌨R] [Kiểm tra port: [____] ⏎]┐
├ ⚠ Conflict: 8080 — my-api muốn dùng, đang bị `node` PID 4120 (không quản lý) giữ          │
│   [Dùng 8081] [Dùng 8082] [Xem process] [Bỏ qua]                                           │
├ Toolbar: [🔍 port/process/project] [Giao thức: TCP] [x] Chỉ managed  [Trạng thái ▾]        │
├ Table ──────────────────────────────────────────────────────────────────────────────────┤
│ Port    Địa chỉ        Process (PID)        Project     Quản lý   Trạng thái     Actions   │
│ :8080 ⚠ 127.0.0.1      node (4120)          —           ○ ngoài   ⚠ Conflict     [Release…]│
│ :9090   0.0.0.0        java (4188)          my-api      ● DWP     ● Listening    ↗ ⧉ [Release]│
│ :5173   127.0.0.1      vite (5011)          web         ● DWP     ● Listening    ↗ ⧉ [Release]│
│ :5432   127.0.0.1      postgres (812)       —           ○ ngoài   ● Listening    ⧉         │
├ Kết quả kiểm tra (Alert nhỏ, sau khi nhập): ✓ 3000 rảnh · gợi ý gần nhất: 3000, 3001      │
```
`↗` mở URL · `⧉` copy URL/port · Release = dừng managed process (confirm); với process ngoài: friction cao (typed confirm + cảnh báo).

**Component antd:** `Table` (virtual), `Input.Search` (kiểm tra port, `enterButton`), `Alert` (conflict, `showIcon`, `action`), `Tag`/`StatusTag`, `Switch`/`Checkbox`, `Tooltip`, `Popconfirm`/`Modal.confirm`, `Badge`, `Dropdown`, `Skeleton`, `Empty`; PortChip (06).

**Trạng thái:**
| | |
|---|---|
| Loading | Bảng skeleton; nút Quét `loading`; số “12” thành `—` |
| Empty | “Không có port nào đang lắng nghe” (thường hiếm) + `[Quét lại]`; lọc rỗng: “Không khớp” + xóa lọc |
| Error | Không quét được (quyền/netstat lỗi) → `Alert error` + Retry + gợi ý chạy quyền admin (nếu Windows) |
| Disabled | Release disabled cho port hệ thống/được bảo vệ (lý do trong tooltip) |
| Success | Toast “Đã giải phóng :8080” + dòng cập nhật; kiểm tra port có xanh ✓ hoặc đỏ ✖ kèm chủ sở hữu |

**Hành động / phím tắt:** `R` quét lại · `/` focus tìm · `O` mở URL (dòng chọn) · `C` copy · `Enter` mở chi tiết process (Drawer) · nhập port ở ô kiểm tra + `Enter`.
**A11y:** conflict dùng icon ⚠ + text + màu; bảng `grid`; live-region `aria-live=polite` thông báo kết quả kiểm tra port; PortChip là link/button có `aria-label=":8080, mở trong tab mới"`.
**Responsive:** 1280 đủ cột. 1024: ẩn cột Địa chỉ ◇. 768: Port · Process · State · ⋯; banner conflict giữ nguyên (nút gom `Dropdown`).

---
## 9. Repository Manager  `/repositories` · `/repositories/:id`
**Mục đích:** Git an toàn: status, diff, stage/commit, branch, lịch sử (J6, Flow 5).

```
┌ PageHeader: Repositories ▸ my-api  ⎇ feat/login ▾  ↑2 ↓0  ● dirty   [Fetch][Pull][Push(2)][⋯]┐
├ Segmented: [Changes (5)] [History] [Branches] [Stash (1)]                                    │
├ Splitter ─────────────────┬─────────────────────────────┬──────────────────────────────────┤
│ Staged (2)       [Unstage all]│ Diff: src/auth.ts  [Split|Unified] [‹ ›]                      │
│ ✓ M src/auth.ts          │ @@ -12,6 +12,9 @@                                            │
│ ✓ A src/login.ts         │  12  function login() {                                       │
│ Changes (3)    [Stage all]│ -13    return old();                                          │
│ ▌M README.md        [+] │ +13    return validate(token);                                │
│   M pom.xml         [+] │ +14    // …                                                    │
│   ? .env  ⚠secret?  [+] │  15  }                                                        │
│ Conflicts (0)            │ [Stage hunk] [Discard hunk…]                                  │
│ ─────────────────────────│                                                               │
│ Commit                    │                                                               │
│ [Tóm tắt (≤72) 34/72____] │                                                               │
│ [Mô tả…                 ]│                                                               │
│ [x] Amend   [ Commit ⌨Ctrl+Enter ]  3 file · +45 −12 · trên feat/login                    │
└───────────────────────────┴───────────────────────────────────────────────────────────────┘
History view: bảng commit (graph lane SVG) · hash · message · tác giả · thời gian; chọn → files changed + diff.
Branches view: Tree local/remote; ahead/behind; [Checkout][Merge…][Rebase…][Xóa…].
```
Thao tác phá hủy (Discard, `reset --hard`, `clean`, xóa branch, force push, amend đã push) → `Modal.confirm` nêu hệ quả cụ thể + typed confirm; hệ thống **tự backup (stash/ref)** và toast “Khôi phục” (Flow 5).

**Component antd:** `Segmented`, `Splitter` (3 pane), `Tree`/`List` (nhóm file, icon trạng thái), `Checkbox`, `Input`/`Input.TextArea` (`showCount`), `Button`, `Dropdown`, `Select` (branch, searchable), `Tag` (branch/tag), `Table` virtual (history), `Modal.confirm`, `Alert` (conflict/secret warning, in-merge banner), `Tooltip`, `Badge`, `Timeline` (reflog), `Skeleton`, `Empty`; **DiffViewer** (CodeMirror 6 merge view bọc theo token, split/unified).

**Trạng thái:**
| | |
|---|---|
| Loading | Danh sách file skeleton; diff “Đang tải diff…”; nút Fetch/Pull/Push `loading` + tiến độ trong Tasks |
| Empty | Chưa có repo: “Project chưa link Git” + `[Khởi tạo]` `[Link repo]` `[Clone]`; Changes rỗng: “Working tree sạch ✓” |
| Error | Git lỗi: `Alert` có **stderr rút gọn** + `[Xem đầy đủ]` + `[Thử lại]`; auth fail: gợi ý cấu hình credential; `git` không có trong PATH: `Result` hướng dẫn |
| Disabled | Commit disabled khi: không có staged / message rỗng / đang conflict (tooltip lý do); Push disabled khi behind>0 (gợi ý Pull) |
| Success | Toast “Commit a1b2c3d” + `[Hoàn tác]` (reset --soft, 10s) |
| Conflict | Banner đỏ “Đang merge/rebase — n file xung đột” + `[Mở file]` `[Abort]` `[Tiếp tục]` |

**Hành động / phím tắt (khi focus vùng Git):** `s` stage · `u` unstage · `Ctrl+Enter` commit · `Ctrl+Shift+P` push · `F` fetch · `]`/`[` file/hunk kế/trước · `Ctrl+Z` hoàn tác commit gần nhất (toast) · `/` tìm.
**A11y:** diff dùng ký hiệu `+/-` + màu (không chỉ màu); danh sách file `role=listbox` multi-select; focus order: file list → diff → commit box; cảnh báo secret dùng `role=alert`.
**Responsive:** 1280: 3 pane (file list 25% · diff 45% · commit 30% hoặc commit dưới file list). 1024: 2 pane (list + diff), commit box sticky dưới list. 768: 1 pane tuần tự (Segmented Files|Diff|Commit).

---
## 10. Environment Manager  `/environments` · `/environments/:profileId`
**Mục đích:** profile kế thừa, biến, secret, so sánh, validate (J7).

```
┌ PageHeader: Environments                         [+ Profile] [Import ▾] [Export ▾]       ┐
├ Splitter ────────────┬────────────────────────────────────────────────────────────────┤
│ Tree profile (kế thừa)│ Profile: dev  (kế thừa: base)     Scope: [Project my-api ▾]      │
│ ▾ base                │ Segmented: [Biến] [So sánh] [Lịch sử] [Xem resolve]              │
│   ▾ dev  ▌            │ [🔍] [+ Biến] [Dán .env…]                       [Validate ✓ 1⚠]  │
│     ○ dev-local       │ Tên            Giá trị               Nguồn       Loại    ⋯       │
│   ▸ staging           │ PORT           8080                  profile     plain   ✎ 🗑     │
│   ▸ prod (🔒)         │ DB_URL         ••••••••  👁 📋        ← base      secret  ✎ 🗑     │
│ + Profile mới         │ JWT_SECRET *   (chưa đặt)  ⚠ required              secret  [Đặt]    │
│                       │ LOG_LEVEL      debug (override)      ↑ base=info  plain   ✎ ↺     │
├ So sánh: [dev ▾] ⇄ [staging ▾]  chỉ khác biệt [x]                                          │
│  + NEW_FLAG  dev=true │ ~ DB_URL  ••••• ≠ ••••• │ − OLD_VAR  staging only                   │
└───────────────────────┴───────────────────────────────────────────────────────────────┘
```
“Xem resolve” hiển thị bảng cuối cùng theo precedence (`01 §4`), cột “Thắng bởi” (hệ thống / project / profile / workspace / .env / action override), highlight biến bị ghi đè.

**Component antd:** `Tree` (draggable cho kế thừa), `Splitter`, `Table` (editable bằng `Form` + inline), `Segmented`, `Input`, `Input.Password`-style **SecretField** (06), `Tag` (nguồn), `Switch`, `Select`, `Modal`/`Drawer` (import .env/JSON/YAML/properties với preview diff), `Alert`, `Tooltip`, `Dropdown`, `Popconfirm`, `Table` diff (compare), `Skeleton`, `Empty`.

**Trạng thái:**
| | |
|---|---|
| Loading | Tree + bảng skeleton |
| Empty | Chưa có profile: “Tạo profile đầu tiên (Dev/Test/Staging/Prod)” + `[Tạo Dev]` + `[Import .env]`; profile rỗng: “Chưa có biến” + `[+ Biến]` `[Dán .env]` |
| Error | Lỗi parse khi import: danh sách dòng lỗi (line:col) + giữ nội dung; vòng kế thừa: `Alert` “base → dev → base không hợp lệ” và chặn lưu |
| Disabled | Profile `prod` có khóa 🔒: sửa cần xác nhận; xóa profile đang được dùng bị disabled (liệt kê nơi đang dùng) |
| Success | Toast “Đã lưu 3 thay đổi” + `[Hoàn tác]`; ghi chú “Process đang chạy không bị ảnh hưởng” (AC2 FR-07) |

**Hành động / phím tắt:** `Ctrl+S` lưu · `Ctrl+N` biến mới · `Ctrl+Shift+V` dán .env · `Ctrl+E` toggle reveal (dòng chọn, tự ẩn sau 10s) · `Del` xóa biến (undo toast).
**A11y:** SecretField: nút reveal `aria-pressed`, giá trị ẩn dùng `type=password`-tương đương (không để lộ trong DOM text khi masked), thông báo reveal `aria-live`; bảng edit inline giữ focus sau Enter; Tree `role=tree`.
**Responsive:** 1280: 2 pane. 1024: Tree thu thành `Select` profile trên cùng. 768: Tree là Drawer, bảng cột Tên · Giá trị · ⋯.

---
## 11. Workspace Manager  `/workspaces` · `/workspaces/:id`
**Mục đích:** bật/tắt nhóm service theo dependency (J2, Flow 2).

```
┌ PageHeader: Workspaces ▸ shop  ● 4/5 đang chạy   [▶ Start All] [■ Stop All] [↻ Restart] [Build All] [Test All] [⋯]┐
├ Tabs: Tổng quan │ Env chung │ Cấu hình                                                        │
├ Splitter ─────────────────────────────────────────┬──────────────────────────────────────────┤
│ Dependency graph (xyflow, read-only, auto-layout) │ Services (Table)                          │
│                                                   │ Tầng Service  State     Port  Ready  Actions│
│   [db ●]──▶[api ●]──▶[web ●]                      │ 1    db       ● Running :5432 ✓ 3s   ■ ↻   │
│   [redis ●]─┘   └──▶[worker ✖]                    │ 1    redis    ● Running :6379 ✓ 1s   ■ ↻   │
│                                                   │ 2    api      ● Running :8080 ✓ 12s  ■ ↻   │
│  Chú thích: ● chạy ✖ lỗi ◌ chờ ⊘ bị chặn          │ 3    web      ● Running :5173 ✓ 5s   ■ ↻   │
│                                                   │ 3    worker   ✖ Failed  —    ✖ exit 1  ▶ log│
│                                                   │ Banner: 1 lỗi · 0 bị chặn  [Retry worker]    │
├ Kế hoạch start (khi bấm Start All, Collapse): tầng 1 db‖redis → 2 api → 3 web‖worker          ┤
└───────────────────────────────────────────────────┴──────────────────────────────────────────┘
```
Danh sách `/workspaces`: bảng workspace (tên, số service, trạng thái tổng hợp, [Start]/[Stop]) + `[+ Workspace]`. Tab “Cấu hình”: thêm/bớt project, vẽ phụ thuộc (kéo cạnh trong graph chế độ sửa), readiness/health/timeout mỗi service, env override theo project.

**Component antd:** `Tabs`, `Splitter`, `Table`, `Button`/`Space.Compact` (nút nhóm), `Dropdown`, `Tag`/`StatusTag`, `Steps`/`Collapse` (kế hoạch start), `Alert`, `Progress` (n/m), `Modal.confirm` (Stop All: “Sẽ dừng 5 service theo thứ tự ngược”), `Form` (cấu hình), `Tooltip`; **DepGraph** (@xyflow/react + token, 06).

**Trạng thái:**
| | |
|---|---|
| Loading | Graph skeleton (khung + 3 node xám) + bảng skeleton |
| Empty | “Workspace chưa có project” + `[Thêm project]`; danh sách rỗng: “Tạo workspace để quản lý nhiều service cùng lúc” + `[+ Workspace]` |
| Error | Vòng phụ thuộc: `Alert` + highlight cạnh gây vòng, chặn Start; service lỗi: hàng đỏ + `[Xem log]` (Flow 4); pre-flight fail: danh sách vấn đề + Fix link |
| Partial | Banner tóm tắt “3 chạy · 1 lỗi · 1 bị chặn”; service đã lên không bị dừng (AC2 FR-08) |
| Disabled | `Start All` disabled khi tất cả đã chạy; `Stop All` disabled khi không chạy; tooltip lý do |
| In progress | `Start All` → `Stop` + `Progress` n/m; từng hàng Starting + đếm ngược readiness |

**Hành động / phím tắt:** `Ctrl+Shift+F5` Start All (khi ở màn Workspace; palette: `>Start workspace`) · `Shift+F5` Stop All · `Enter` mở service → Project/Execution · `R` retry service lỗi · `G` focus graph, mũi tên chọn node.
**A11y:** graph có bản tương đương dạng bảng (cột “Tầng/Phụ thuộc”) → đọc được không cần graph; node có `aria-label="api, Running, phụ thuộc db và redis"`; graph điều hướng bằng bàn phím (Tab/Arrow), không phụ thuộc chuột.
**Responsive:** 1280: graph + bảng ngang. 1024: graph trên (thu nhỏ), bảng dưới. 768: chỉ bảng; graph trong Drawer “Xem đồ thị”.

---
## 12. Workflow Builder  `/workflows` · `/workflows/:id`
**Mục đích:** dựng DAG quy trình, chạy, xem trạng thái/log từng node (FR-11).

```
┌ PageHeader: Workflows ▸ release-pipeline   ◌ Draft · Đã lưu 10:02   [Template ▾] [▶ Chạy ⌨F5] [Lưu ⌨Ctrl+S]┐
├ Palette ┬ Canvas (xyflow, grid nền token) ──────────────────────────┬ Inspector ───────────────┤
│ Node    │                                                            │ Node: build-api           │
│ ▸ Action│  [Checkout ✓]──▶[Build api ●]──▶[Test api ◌]──▶[Deploy ◌]   │ Loại: Action              │
│ ▸ Song  │        └──▶[Build web ✓]──▶[Test web ◌]──┘                  │ Action: [api/build ▾]     │
│   song  │                                                            │ Timeout [300] s Retry [1] │
│ ▸ Điều  │ ┌ minimap ┐ [+][-][fit]                                    │ Khi lỗi: (•)Dừng ( )Tiếp  │
│   kiện  │                                                            │ Điều kiện: [prev.exit==0] │
│ ▸ Delay │                                                            │ Output → biến: [ARTIFACT] │
│ ▸ Script│                                                            │ Tabs: Cấu hình │ Log      │
├ Bottom: Run #7 ● Running  [Output theo node ▾]  ● Build api 00:12 …  (OutputViewer node chọn)    ┤
```
Chế độ **Run**: canvas read-only, node tô màu theo state (`StatusTag` map) + viền pulse cho Running; click node → Inspector › Log (OutputViewer). Danh sách `/workflows`: bảng (tên, lần chạy cuối, trạng thái, [Chạy]) + template gallery (`Segmented` list).

**Component antd:** `Layout`/`Splitter`, `Collapse`/`Menu` (palette, kéo thả node), `Form` (inspector), `Tabs`, `Select`, `InputNumber`, `Radio`, `Segmented`, `Button`, `Dropdown`, `Tag`/`StatusTag`, `Modal` (template/Chạy với tham số), `Drawer` (lịch sử run, `Timeline`), `Tooltip`, `Alert` (validate: vòng, node thiếu cấu hình), `Skeleton`, `Empty`; **WorkflowCanvas** (xyflow + token, 06), OutputViewer.

**Trạng thái:**
| | |
|---|---|
| Loading | Canvas skeleton (lưới + 3 node xám); Inspector skeleton |
| Empty | Canvas trống: ở giữa “Kéo node từ palette hoặc chọn template” + `[Dùng template]` |
| Error | Validate trước chạy: node lỗi viền đỏ + Inspector hiển thị lý do; vòng lặp bị chặn; lỗi lưu: Alert + giữ draft cục bộ; lỗi runtime: node `Failed` + log |
| Disabled | `Chạy` disabled khi có node không hợp lệ (tooltip liệt kê); sửa node disabled khi run đang chạy (chế độ read-only, banner “Đang chạy”) |
| Success | Run xong: banner “Hoàn tất 9/9 · 1m42s” + `[Xem lịch sử]` |

**Hành động / phím tắt:** `Ctrl+S` lưu · `F5` chạy · `Shift+F5` hủy run · `Del` xóa node/cạnh (undo `Ctrl+Z`/`Ctrl+Shift+Z`) · `Ctrl+D` nhân bản · `Ctrl+A` chọn hết · `+/−/0` zoom/fit · `Tab` chuyển node, `Enter` mở Inspector, mũi tên nudge (Alt).
**A11y:** canvas có chế độ “Danh sách node” (outline Tree, `Segmented` Canvas|Outline) thay thế đầy đủ cho bàn phím/AT; node focus được, `aria-label` có state; màu trạng thái luôn kèm icon; kéo-thả có thao tác tương đương (menu “Thêm vào sau node…”).
**Responsive:** 1280: palette 160px + canvas + inspector 280px. 1024: inspector là Drawer phải; palette thu thành nút `+`. 768: chỉ chế độ Run/Outline (xem), sửa canvas khuyến cáo ≥1024 (Alert thông tin).

---
## 13. Settings  `/settings/:section`
**Mục đích:** cấu hình ứng dụng; ít dùng nên ưu tiên rõ ràng, không cần sáng tạo.

```
┌ PageHeader: Settings                                    [Hoàn tác thay đổi] [Lưu ⌨Ctrl+S]┐
├ Menu dọc (antd Menu) ─┬ Nội dung section ─────────────────────────────────────────────────┤
│ Appearance ▌          │ Giao diện                                                          │
│ Terminal              │  Theme        [Segmented: Hệ thống | Tối | Sáng]                   │
│ Profiles (UI/Terminal)│  Mật độ       (•) Compact  ( ) Comfortable                         │
│ Limits                │  Cỡ chữ       [13 ▾]   Font code [JetBrains Mono ▾]                │
│ Retention             │  Giảm chuyển động [x] theo hệ thống                                │
│ Notifications         │  ── Xem trước ──  (mẫu StatusTag, Table, Terminal 3 dòng)          │
│ Editors ngoài         │                                                                    │
│ Backup / Restore      │                                                                    │
│ Phím tắt              │                                                                    │
└───────────────────────┴────────────────────────────────────────────────────────────────────┘
```
Các section:
| Section | Nội dung chính |
|---|---|
| Appearance | Theme (system/dark/light), mật độ (compact/comfortable), cỡ chữ, font, reduced motion, xem trước |
| Terminal | Theme (xterm ANSI palette chọn trong preset), font, scrollback (mặc định 10k), cursor, screen reader mode, copy-on-select |
| Profiles | UI profile (workspace mặc định, layout, favorites, phím tắt) · Terminal profile (cmd/args/cwd/env/startup; trạng thái available/unavailable) — CRUD/switch/import/export |
| Limits | Concurrent executions, buffer size, timeout mặc định, process polling interval |
| Retention | Giữ log N ngày / M MB; xóa thủ công |
| Notifications | Bật theo loại/severity, desktop notification, theo project, quiet hours |
| Editors ngoài | VS Code / IntelliJ / VS: đường dẫn/ lệnh mở, test |
| Backup | Export (mặc định **không secret**, checkbox opt-in kèm cảnh báo), Import/Restore với preview, lịch sử backup |
| Phím tắt | Bảng phím tắt xem/gán lại, phát hiện xung đột |

**Component antd:** `Menu` (inline), `Form`, `Segmented`, `Radio`, `Switch`, `Select`, `InputNumber`, `Slider`, `Table` (profile/phím tắt), `Modal`/`Drawer` (sửa profile), `Upload` (import), `Alert`, `Popconfirm`, `Tooltip`, `Collapse`, `Skeleton`, `Result`, `Divider`.
Cài đặt **áp dụng ngay (live preview) cho Appearance**; còn lại cần `Lưu`. Thanh dính đáy hiện “Có thay đổi chưa lưu (3)” khi dirty.

**Trạng thái:**
| | |
|---|---|
| Loading | Form skeleton theo section |
| Empty | Profiles trống: “Chưa có terminal profile — `[Phát hiện shell]`”; Backup history rỗng: “Chưa có bản backup” |
| Error | Lưu lỗi: Alert + giữ giá trị; import file hỏng: `Alert` + dòng lỗi; shell phát hiện thấy nhưng chạy lỗi: đánh dấu unavailable + lý do |
| Disabled | `Lưu` disabled khi không dirty/ không hợp lệ; editor ngoài chưa cấu hình: nút “Mở trong IDE” ẩn ở nơi khác kèm CTA vào đây |
| Success | Toast “Đã lưu cài đặt”; Appearance áp dụng tức thì (không chờ lưu) |

**Hành động / phím tắt:** `Ctrl+S` lưu · `Ctrl+,` mở Settings (palette: `>Settings`) · `Esc` thoát (hỏi nếu dirty) · phím tắt: đặt phím bằng cách nhấn tổ hợp trong ô; `Backspace` xóa.
**A11y:** Menu dọc là `nav` con có `aria-current`; mỗi section 1 `h2`; ô gán phím có hướng dẫn và `aria-live`; xem trước theme không bẫy focus; mọi control có label.
**Responsive:** 1280: Menu 200px + nội dung (max-width 720px, căn trái). 1024: Menu 160px. 768: Menu thành `Select`/tab ngang trên cùng.

---
## Ma trận phủ 13 màn hình × yêu cầu
| # | Màn | Loading | Empty | Error | Disabled | Success | Phím tắt | Responsive 3 mức | Dark+Light |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Overview | ✓ | ✓ | ✓ (theo widget) | – | – | ✓ | ✓ | ✓ |
| 2 | Project Explorer | ✓ | ✓✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 3 | Project Detail | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 4 | Action Config | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 5 | Execution Center | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 6 | Terminal Workspace | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 7 | Process Manager | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 8 | Port Manager | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 9 | Repository Manager | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 10 | Environment Manager | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 11 | Workspace Manager | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 12 | Workflow Builder | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 13 | Settings | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
