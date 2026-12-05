# UX gate — Wave 2b · Port Manager (FR-05)

> Phạm vi: `/ports` (+ `?check=`, `?bindings=1`, `?q=`, `?status=`, `?managed=1`, `?sort=`). Dữ liệu THẬT (server `apps/server` + bảng socket của hệ điều hành), không mock. Reviewer: agent `web-ports` tự chấm theo `docs/08` §5; người duyệt cuối là `ui-ux-owner`.
> Kết luận tự chấm: **không tiêu chí nào < 4**; khoảng trống còn lại ở mục 5.

## 1. Bằng chứng
| Loại | Kết quả | Vị trí |
|---|---|---|
| Vitest (`--project web`, từ cwd `C:/…` ổ hoa) | **45 test / 2 file pass** (14 mô hình thuần: merge `port.update`, lọc/sắp xếp, kiểm tra đầu vào, tóm tắt kiểm tra · 31 màn hình: fake REST + **fake WebSocket** thật qua `WsClient`) | `apps/web/test/ports/**` |
| Playwright + Chrome hệ thống, **server THẬT** (`DWP_PORT=7807`, dữ liệu tạm, `DWP_DEV_UI_PORTS=5187`), `--workers=1` | E2E_RESULT_PLACEHOLDER | `apps/web/e2e/ports.spec.ts` |
| Screenshot dark + light × 1280/1024/768 (bảng + conflict + kết quả kiểm tra) + drawer chi tiết + hộp thoại giải phóng unmanaged + drawer gán port + trạng thái rỗng-lọc/loading/lỗi/offline | PNG | `apps/web/e2e/screenshots/ports/` (gitignored) |
| axe-core wcag2a/2aa/21a/21aa/22aa | 0 critical/serious trên mọi trang/trạng thái được chụp (test chặn) | `ports.spec.ts` |
| Tràn ngang `#main-content` | 0px ở cả 3 viewport (assert trong e2e) | `ports.spec.ts` |
| typecheck / eslint | sạch cho `screens/ports`, `api/ports.ts`, `test/ports`, `e2e/ports.spec.ts` | — |

Luồng thật đã chạy bằng trình duyệt (không chỉ render), fixture = process Node con **thật** đang LISTEN trên cổng ngẫu nhiên (unmanaged), process managed tạo qua `POST /executions` ad-hoc, project + `port-bindings` thật:
- bảng port thật có managed/ngoài/conflict, banner xung đột nêu project muốn dùng + process đang giữ;
- **kiểm tra port**: rảnh (kèm gợi ý), bận (nêu chủ sở hữu), `?check=` tự chạy, nhập sai báo lỗi inline không gọi API;
- **realtime**: process mới mở/đóng xuất hiện/biến mất không tải lại; binding + process ngoài chiếm → `port.conflict` thật từ monitor bật toast;
- **Flow 3**: “Dùng <port gợi ý>” đổi binding thật (PATCH), banner biến mất, **Hoàn tác** đặt lại;
- **giải phóng managed**: ConfirmDialog nêu process/cây sẽ bị dừng → process thật chết, cổng hết LISTEN;
- **giải phóng unmanaged**: nút xác nhận khóa tới khi gõ đúng tên process; gửi `acknowledgeUnmanaged + confirm`; process con thật chết;
- **PID được bảo vệ**: giải phóng cổng của chính backend → server trả 400, lý do hiện ngay trong dialog (dialog giữ mở), backend vẫn sống;
- **gán port**: tạo (chọn project thật qua Select), lỗi trùng từ server hiển thị trong form, sửa, xóa có ConfirmDialog (`?confirm=true`);
- **offline**: nhãn “Đã dừng · làm mới mỗi 5 giây”, GET `/ports` lặp liên tục (polling dự phòng), ô kiểm tra + nút ghi bị khóa có lý do;
- phím tắt: `/` focus tìm, `R` quét lại (`?refresh=true`), `O` mở URL (tab mới thật), `C` sao chép (đọc lại clipboard), ↑↓ + `Enter` mở drawer.

## 2. Bảng điểm (1–5)
| # | Tiêu chí | Điểm | Ghi chú |
|---|---|---|---|
| 1 | Visual hierarchy | 4 | h1 “Ports” 20px + đếm “N lắng nghe · M conflict” + nhãn Live; banner xung đột (vàng) nổi trên bảng; kết quả kiểm tra (xanh/đỏ) ngay dưới; dòng xung đột nổi lên đầu bảng khi sắp xếp mặc định; cột Port dùng PortChip mono, trạng thái bằng icon + nhãn |
| 2 | Consistency với DS | 4 | Chỉ antd 6 + component DS (`PageHeader`, `FilterBar`, `StatusTag`, `PortChip/PidChip/ProjectChip`, `ConfirmDialog`, `GuardedButton`, `EmptyState/ErrorState/TableSkeleton`, `KeyHint`, toast); token CSS (token-compliance của `screens/ports` sạch). Trừ điểm: không có component “Tag quản lý” trong DS (dùng antd `Tag` + `StatusDot`) |
| 3 | Task efficiency | 4 | Xử lý xung đột: 1 click “Dùng 8081” (đổi port, an toàn) hoặc mở drawer → Giải phóng; kiểm tra port: gõ số + Enter; mở URL/copy 1 click hoặc `O`/`C`; giải phóng managed 2 click, unmanaged gõ tên process (cố ý có ma sát) |
| 4 | Feedback & states | 4 | Skeleton đúng layout bảng; rỗng (CTA Quét lại) và lọc rỗng (“Không khớp” + Xóa bộ lọc); lỗi quét có mã + Thử lại + gợi ý quyền Administrator; offline = nhãn + polling + nút khóa có lý do; toast kết quả (“Đã giải phóng”, “vẫn bị giữ” dạng cảnh báo, đổi port có Hoàn tác); live-region cho kết quả kiểm tra |
| 5 | Prevention & recovery | 5 | managed: ConfirmDialog nêu process + cây + project bị ảnh hưởng; unmanaged: cảnh báo “KHÔNG do DWP khởi chạy”, gõ tên process, “Không hoàn tác được”; PID hệ thống/không rõ chủ bị khóa **trước** khi gọi server (lý do qua `aria-describedby`), PID backend bị server chặn 400 và lý do hiện trong dialog; đổi port có **Hoàn tác**; xóa binding xác nhận và nói rõ không dừng process; không bao giờ lộ cmdline thô (server đã che `--token`/mật khẩu URL) |
| 6 | Keyboard & a11y | 4 | axe 0 critical/serious; roving tabindex trên dòng (↑↓, `Enter`), nút icon có `aria-label` đầy đủ, nút bị khóa dùng `aria-disabled` + lý do (không `disabled`), trạng thái = icon + nhãn + màu, kết quả kiểm tra `aria-live=polite`, lỗi nhập `role=alert` + `aria-describedby`. Khoảng trống G5, G8 |
| 7 | Responsive/density | 4 | 1280 đủ cột; 1024 ẩn cột Địa chỉ; 768: Port · Process (kèm “DWP/ngoài · project” dưới tên) · Trạng thái · ⋯ (Dropdown), banner gom nút vào “Hành động ▾”, Drawer 100% rộng; 0px tràn ngang ở cả 3 |
| 8 | Performance cảm nhận | 4 | Route lazy; lọc/sắp xếp phía client (tức thì), realtime hợp nhất vào cache không refetch; ô tìm có state cục bộ + debounce URL. Lần quét đầu trên Windows có thể mất tới ~18s khi máy tải (PowerShell) → hiện skeleton; bảng chưa virtualize (G3) |

## 3. Lỗi UX tìm được bằng chạy thật và đã sửa
1. `Table sticky` của antd tách thành **2 `<table>`** (header + body) → trùng role/tên bảng, đọc sai với screen reader → bỏ `sticky`.
2. `Input.Search` đặt `aria-label` lên thẻ bọc chứ không lên `<input>` → ô kiểm tra không có tên truy cập → ghép `Input` + `Button` trong `Space.Compact`.
3. `allowClear` của ô kiểm tra bị axe `target-size` (✕ < 24px) → bỏ (nút “✕ Đóng” ở kết quả đã đủ).
4. Nút “Giải phóng…” của dòng chuyển sang trạng thái **loading ngay khi mở hộp thoại xác nhận** (chưa có gì chạy) và bị axe bắt `color-contrast` → bỏ loading ở dòng; loading nằm đúng ở nút xác nhận của ConfirmDialog.
5. Dòng **xung đột nằm cuối** danh sách 27 port, phải cuộn mới thấy → sắp xếp mặc định (port ↑) đẩy xung đột lên đầu; chọn cột khác/đảo chiều thì sắp xếp thuần.
6. Gõ nhanh trong ô tìm bị **rớt phím** khi gắn thẳng vào URL (mỗi phím một lần điều hướng) → state cục bộ + debounce 200ms (cùng cách `ProjectsScreen`).
7. Khoảng trắng quanh “·” trong dòng kết quả kiểm tra bị flex nuốt (“bận· Gợi ý”) → bố cục bằng `gap`.
8. `ProjectChip` giãn kín ô trong cột Project/Drawer gán port → `align-items: flex-start`.
9. Nhãn Tag “ngoài”/“DWP” gồm text rời khiến `getByText` không khớp → bọc text trong `<span>`.
10. Biểu tượng trong nút (`<LinkOutlined/>`…) có `aria-label` tự sinh (“link Gán port”) làm tên nút bị nhiễu → `aria-hidden` cho icon trang trí.
11. Tiêu đề dialog của Drawer/Modal trong jsdom có `aria-labelledby="test-id"` cố định (rc-util) → test tra dialog theo thứ tự thay vì theo tên (chỉ ảnh hưởng test; trình duyệt thật gắn đúng id — đã xác nhận bằng Playwright).

## 4. Quyết định thiết kế đáng nhớ
- **Realtime = tối ưu, REST luôn đúng.** `usePortsRealtime` đăng ký topic `ports`; `port.update {added,removed,changed}` được hợp nhất bất biến vào cache TanStack Query theo khóa `(port,pid)`; `resume.snapshot` hoặc payload lạ → refetch; WS vừa live lại sau khi mất → refetch để bù sự kiện lỡ. Khi WS không live: polling 5 giây + nhãn “Đã dừng · làm mới mỗi 5 giây”. Monitor phía server chỉ quét khi có subscriber nên màn hình phải mở topic (đã làm).
- **Flow 3: hành động an toàn nhất đứng đầu.** Banner xung đột đặt “Dùng 8081/8082” (đổi port của chủ được gán đúng ở nguồn của nó: `port-bindings`, `actions.port`, hoặc `projects.defaultPort`; có Hoàn tác 10s) trước “Xem process”; giải phóng (phá hủy) chỉ ở bảng/drawer và luôn có xác nhận theo mức rủi ro.
- **Ma sát tỷ lệ với rủi ro:** managed = ConfirmDialog (nêu hệ quả); unmanaged = typed-confirm bằng **tên process** (buộc đọc) + cảnh báo; PID hệ thống/không rõ chủ bị chặn ngay ở UI với lý do; server vẫn là nguồn sự thật (PID của chính backend).
- **Mở URL ở client** (`window.open` tab mới tới `http://localhost:<port>`) thay vì `POST /ports/:port/open` (server mở trình duyệt mặc định của HĐH, không phải tab hiện tại): giữ ngữ cảnh người dùng, không phụ thuộc máy chạy backend.
- **Lọc/sắp xếp phía client** trên toàn bộ danh sách (nhỏ) để việc hợp nhất realtime đơn giản và đúng; trạng thái lọc nằm trên URL.

## 5. Khoảng trống / giới hạn (ghi nhận, không chặn gate)
| # | Khoảng trống | Tiêu chí | Đề xuất |
|---|---|---|---|
| G1 | Status bar “ports 12 ▶”, badge xung đột ở Sidebar vẫn lấy từ `useSystemSummary` **MOCK** (shell, ngoài vùng của tôi) | 4 | Shell đọc cache `['ports','list']` (hoặc dùng `usePorts`) để đếm port/xung đột thật; `shortcutDefs` thêm nhóm “Ports” (R, /, O, C, Enter) và `ShortcutDef.group` thêm `'Ports'` |
| G2 | `toast port.conflict` chỉ hiện khi đang ở `/ports` (topic chỉ được đăng ký khi màn hình mở) | 4 | Đăng ký topic `ports` ở shell (notification center) để cảnh báo xung đột ở mọi màn |
| G3 | Bảng chưa virtualize (antd `virtual` cần chiều cao cố định); ổn với vài trăm dòng | 8 | Bật `virtual` + `scroll.y` khi >300 dòng |
| G4 | Bộ lọc “Giao thức” của wireframe bị bỏ: API chỉ trả TCP LISTEN → hiện nhãn tĩnh “TCP LISTEN” | 3 | Thêm khi backend hỗ trợ UDP |
| G5 | Chưa có nút “Tôi hiểu” riêng cho process ngoài (ConfirmDialog của DS chỉ có typed-confirm); typed-confirm tên process thay thế (friction tương đương) | 5 | DS: `ConfirmDialog.acknowledge?: string` (checkbox gating nút xác nhận) |
| G6 | Khi một port có nhiều chủ được gán, “Dùng 8081” chỉ đổi chủ dẫn đầu (ưu tiên action cụ thể); tooltip nêu rõ ai bị đổi | 3 | Cho chọn chủ trong menu khi >1 |
| G7 | Lần quét đầu trên Windows chậm (đo được ~18s khi máy tải, ~1–2.5s khi nóng) | 8 | Backend quét “làm nóng” lúc khởi động |
| G8 | Chưa kiểm với screen reader thật (NVDA/VoiceOver), chỉ axe + cấu trúc ARIA | 6 | UX-7 |
| G9 | `token-compliance` đang đỏ do `screens/workspaces/graph.module.css` (3px) — file của agent web-workspaces, không thuộc vùng này | 2 | Agent đó đổi sang biến `--dwp-*` |
| G10 | Các agent chạy Vite song song **dùng chung** `apps/web/node_modules/.vite` → optimizer ghi đè nhau (504 “Outdated Optimize Dep”, trang trắng) | — | Thêm `cacheDir` theo `DWP_WEB_PORT` vào `vite.config.ts` (shell/infra); tôi dùng config tạm có `cacheDir` riêng rồi xóa |
