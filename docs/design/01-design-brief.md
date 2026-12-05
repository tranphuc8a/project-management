# 01 — Design Brief: Developer Workspace Portal (DWP)

> UX-0 · Nguồn: `08-ux-governance.md` (ưu tiên) > `05-uiux-spec.md` > `01-product-spec.md`. Tài liệu này là đầu vào cho IA (02), flows (03), wireframes (04), tokens (05), components (06).

## 1. Bối cảnh & vấn đề
Lập trình viên làm đa dự án/đa service trên một máy phải nhảy giữa nhiều terminal, IDE, Task Manager, `netstat`, Git GUI, file `.env`. Hậu quả: quên service nào đang chạy, port conflict bất ngờ, không nhớ lệnh build, mất output khi đóng terminal, lỡ commit nhầm/mất thay đổi.

DWP là **web app local-first, một control plane cho vòng đời dự án**: import → build → run → quan sát → debug → commit. Một người dùng, một máy, bind localhost.

## 2. Persona

### P1 — "Minh", full-stack dev đa service (chính, ~70% thời gian dùng)
- 3–8 service (Spring Boot + React + Postgres/Redis qua compose) chạy cùng lúc, Windows + WSL.
- Mục tiêu: bật cả stack bằng 1 hành động, biết service nào lỗi/ở port nào, xem log nhanh.
- Đau: port bị chiếm, thứ tự khởi động, `.env` mỗi nơi một kiểu, mở 6 cửa sổ terminal.
- Hành vi: keyboard-first, chạy DWP cạnh IDE ở nửa màn hình (1024–1280px), dark mode.

### P2 — "Lan", backend dev cẩn thận với Git/env (phụ)
- Quản lý profile Dev/Staging/Prod, secret, so sánh env; thao tác Git thường xuyên.
- Mục tiêu: không bao giờ commit secret/ mất thay đổi chưa commit; biết chính xác lệnh sẽ chạy với env nào.
- Đau: sợ `reset --hard`, không rõ biến nào thắng precedence.

### P3 — "Hải", tech lead / người onboard (thỉnh thoảng)
- Import workspace mẫu cho đồng đội, export/backup cấu hình (không secret).
- Mục tiêu: người mới `git clone` → import → Start workspace trong < 5 phút.
- Đau: README “chạy 7 lệnh theo thứ tự”.

## 3. Jobs to be done (ưu tiên giảm dần)
| # | JTBD | Màn chính | Mục tiêu click |
|---|---|---|---|
| J1 | Build / Run / Stop một project | Project Explorer (card), Project Detail | ≤ 3 click, hoặc 1 phím (`F5`) |
| J2 | Bật/tắt cả workspace đúng thứ tự | Workspace Manager | 1 click Start All |
| J3 | Biết cái gì đang chạy ở port nào, giải phóng port | Port Manager, status bar | ≤ 2 click |
| J4 | Hiểu vì sao execution fail | Execution Center + OutputViewer | ≤ 2 click từ toast lỗi |
| J5 | Làm việc trong terminal thật mà không mất session | Terminal Workspace | Reconnect tự động |
| J6 | Commit/đồng bộ Git an toàn | Repository Manager | Stage → Commit ≤ 4 thao tác, không mất dữ liệu âm thầm |
| J7 | Quản lý env/secret có kiểm soát | Environment Manager | Thấy precedence + preview |
| J8 | Quan sát sức khỏe máy/dự án | Overview, status bar | 0 click (glanceable) |

## 4. Nguyên tắc thiết kế
Gồm 7 nguyên tắc từ `08 §2` và bổ sung diễn giải thiết kế:

1. **Task-first** — mỗi màn hình có 1 JTBD chính; hành động chính nằm ngay nơi nhìn (Build/Run/Stop trên card).
2. **Status luôn thấy** — 1 bản đồ màu + 1 component `StatusTag` cho Execution/Process/Service; không bao giờ dùng màu một mình (luôn kèm icon/nhãn).
3. **Không chặn** — tác vụ dài đi vào bottom panel/toast; không modal lồng; không spinner toàn trang.
4. **Phòng hơn chữa** — preview “lệnh sẽ chạy”, resolve env, cảnh báo port conflict *trước* Start, validate inline.
5. **Nguy hiểm phải rõ hệ quả** — ConfirmDialog nêu số file/process/commit bị ảnh hưởng; typed-confirm cho phá hủy không hoàn tác; undo toast khi có thể.
6. **Keyboard-first** — mọi hành động chính có phím + mục trong Command Palette; `?` mở cheat sheet.
7. **Compact mặc định** — mật độ cao, tùy chọn comfortable.
8. *(bổ sung)* **Progressive disclosure** — mặc định cho thấy 20% cấu hình dùng 80% thời gian (cmd, cwd, env, port); phần còn lại trong “Advanced” collapse.
9. *(bổ sung)* **Local-first honesty** — nói thật trạng thái backend/WS (connected, reconnecting, resyncing); tính năng thiếu (docker/pwsh/WSL) hiển thị `unavailable` + lý do, không ẩn.
10. *(bổ sung)* **Output là công dân hạng nhất** — log/terminal chiếm không gian lớn, đọc được lâu (mono, contrast cao, search nhanh).

## 5. Cảm giác thương hiệu (brand feel)
- Từ khóa: **calm, precise, dense, trustworthy, “cockpit”**. Không vui nhộn, không marketing.
- Tham chiếu: VS Code (shell, bottom panel), Linear (độ gọn, hierarchy), Grafana (status), GitHub dark (palette trung tính lạnh).
- Hình ảnh: nền xanh-than lạnh (`#0d1117` family), 1 accent xanh dương (`#4c9aff`), màu trạng thái chỉ dùng cho **ý nghĩa** (không trang trí).
- Typography: Inter 13px UI; JetBrains Mono cho code/output/port/PID; số dùng `tabular-nums`. Heading ≤ 20px.
- Chuyển động: ngắn (150ms), chỉ để phản hồi trạng thái (pulse cho Running, fade/slide panel); tôn trọng `prefers-reduced-motion`.
- Giọng văn (copy): ngắn, chủ động, kỹ thuật chính xác; tiếng Việt cho nhãn UI chính, giữ thuật ngữ Anh (Build, Run, Port, Branch…). Lỗi = nguyên nhân + việc nên làm (“Port 8080 đang bị `node` (PID 4120) chiếm. Dùng 8081 / Dừng process”).

## 6. Anti-patterns (cấm)
| Anti-pattern | Thay bằng |
|---|---|
| Card bọc mọi thứ (generic CRUD admin) | Card chỉ cho project card; còn lại bảng/danh sách/panel phẳng, phân tách bằng border |
| Gradient, glow, shadow nặng | Phẳng; shadow chỉ cho popover/modal |
| Heading to (>20px), padding rộng | Heading 14–20px, spacing 4px grid, compact |
| Modal lồng modal; modal cho việc dài | Drawer/bottom panel/inline; một modal tại một thời điểm |
| Spinner toàn trang | Skeleton theo layout + progressive |
| Trạng thái chỉ bằng màu | Màu + icon + text (a11y, màu mù) |
| Toast cho lỗi cần hành động | Inline Alert/ErrorState có nút Retry/Fix; toast chỉ báo kết quả |
| Confirm “Bạn chắc chứ?” chung chung | Nêu hệ quả cụ thể + nút ghi động từ (“Kill 3 process”) |
| Hiển thị secret mặc định | Mask + reveal có thời hạn, không log |
| Hardcode màu/spacing trong component | Chỉ token từ `theme.ts` (cả xterm/xyflow/CodeMirror/ECharts) |
| Bảng không virtualize cho list lớn | Table virtual / list ảo hóa, DOM bị giới hạn |
| Ẩn tính năng thiếu | Hiện `unavailable` + lý do + hướng dẫn |
| Dùng `@ant-design/pro-components`, Tailwind, thư viện UI thứ hai | Antd 6 + token + CSS variables |

## 7. Ràng buộc
- Antd 6 duy nhất; token tại `apps/web/src/design-system/theme.ts`.
- Dark-first + light đầy đủ; đổi theo OS + toggle.
- Viewport: tối ưu ≥1280, dùng tốt ≥1024 (sidebar thu gọn), tối thiểu 768 (sidebar overlay, bottom panel full-width).
- NFR-02: UI không đơ ở ≥10k dòng/s; WS batching ≤50ms → UI phải batch render (rAF), virtualize.
- NFR-06: contrast WCAG AA (≥4.5:1 text, ≥3:1 UI/non-text), focus ring rõ, axe 0 critical.

## 8. Tiêu chí thành công (đo được)
### 8.1 Hiệu quả tác vụ
| ID | Chỉ số | Ngưỡng | Cách đo |
|---|---|---|---|
| S1 | Số click Build/Run/Stop từ Project Explorer | ≤ 1 (nút trên card); từ bất kỳ màn nào ≤ 3 | Playwright đếm bước |
| S2 | Import project Node → Run thành công (đã có action gợi ý) | ≤ 60s, ≤ 8 thao tác | Playwright + bấm giờ |
| S3 | Start workspace 5 service | 1 click; thấy trạng thái từng service ≤ 1s sau click | Playwright |
| S4 | Từ toast “Execution failed” đến dòng lỗi đầu tiên được highlight | ≤ 2 click, ≤ 5s | Playwright |
| S5 | Port conflict: từ cảnh báo đến giải quyết | ≤ 2 click | Playwright |
| S6 | Git: stage + commit | ≤ 4 thao tác; phá hủy luôn có confirm 100% | E2E |
| S7 | Command Palette: từ `Ctrl+K` đến thực thi hành động | ≤ 4 phím sau khi gõ truy vấn (fuzzy) | Playwright |

### 8.2 Chất lượng giao diện
| ID | Chỉ số | Ngưỡng |
|---|---|---|
| Q1 | Rubric `08 §5` (8 tiêu chí) | mỗi tiêu chí ≥ 4; không tiêu chí ≤ 2 |
| Q2 | axe-core | 0 critical/serious trên mọi màn, cả dark + light |
| Q3 | Contrast text/nền chính | ≥ 4.5:1 (UI/icon ≥ 3:1) — xem `05-design-tokens.md` |
| Q4 | Mọi list có đủ Skeleton/Empty/Error | 100% màn hình (checklist) |
| Q5 | Hành động chính có phím tắt + palette | 100% |
| Q6 | Token compliance | 0 màu hex/px spacing cứng ngoài `theme.ts` (lint/grep) |
| Q7 | Responsive | Không scroll ngang/cắt nội dung ở 1280/1024/768 |

### 8.3 Hiệu năng cảm nhận
| ID | Chỉ số | Ngưỡng |
|---|---|---|
| P1 | Phản hồi hành động (nút → loading/optimistic) | < 100ms |
| P2 | Mở OutputViewer 1M dòng | UI vẫn tương tác; frame ≥ 30fps khi cuộn; DOM rows < 200 |
| P3 | Chuyển route | < 200ms cảm nhận (skeleton ngay) |
| P4 | Mở Command Palette | < 100ms |
| P5 | Reconnect WS sau refresh | Terminal/Execution đang chạy hiện lại ≤ 2s, có indicator “reconnecting” |

### 8.4 Mức độ tin cậy người dùng (đánh giá định tính, usability test nhỏ 3–5 người)
- ≥ 80% hoàn thành 5 luồng chính không cần hướng dẫn.
- 0 trường hợp mất thay đổi chưa commit/ kill nhầm process ngoài quản lý do UI gây hiểu lầm.

## 9. Phạm vi UX-0 → UX-1
- UX-0 (tài liệu này): brief, IA, flows, wireframes, tokens, component inventory.
- UX-1: dựng `design-system` + shell + `/_ds` + prototype Overview/Projects/Terminal bằng dữ liệu giả để duyệt.
- Mọi quyết định trong `docs/design/` là **đề xuất chờ duyệt**; câu hỏi mở nằm cuối báo cáo bàn giao.
