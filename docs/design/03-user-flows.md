# 03 — User Flows

Quy ước: hình chữ nhật = bước UI; hình thoi = điểm quyết định; ô đỏ (`:::err`) = lỗi/nhánh phục hồi. `[Sx]` = chỉ số thành công trong `01 §8`. Mọi bước dài chạy nền (bottom panel/toast), không modal chặn.

---
## Flow 1 — Import project → Build → Run → thấy port → Stop  `[S1, S2]`
Persona P1. Điểm vào: Projects (nút “Import”), hoặc Palette `>Import project`.

```mermaid
flowchart TD
  A(["Projects: Import"]) --> B["Chọn thư mục<br/>Input path + gợi ý recent / nút Browse"]
  B --> C{"Path hợp lệ & đọc được?"}
  C -- "không" --> C1["Inline error dưới input:<br/>lý do cụ thể + sửa"]:::err --> B
  C -- "có" --> D["Detect stack ~ vài giây<br/>Skeleton + 'Đang phát hiện…'"]
  D --> E{"Detector thấy gì?"}
  E -- "không thấy" --> E1["Empty: 'Không nhận ra stack'<br/>CTA: Tạo action thủ công / chọn template"]
  E -- "thấy 1+ stack" --> F["Review gợi ý<br/>Checkbox từng action: build/run/test<br/>Preview lệnh + cwd — KHÔNG ghi đè cấu hình sẵn có"]
  E1 --> F
  F --> G{"Trùng project đã import?"}
  G -- "có" --> G1["Alert: 'Đã import tại …'<br/>Mở project đó / Import lại như bản mới"]:::err
  G -- "không" --> H["Xác nhận Import<br/>nút loading → toast 'Đã thêm my-api' + Undo"]
  G1 --> H
  H --> I["Project Detail > Actions<br/>+ thẻ trong Explorer"]
  I --> J["Build: nút trên card / Ctrl+Shift+B"]
  J --> K["Execution Queued→Starting→Running<br/>Bottom panel > Output tự mở, StatusTag đổi"]
  K --> L{"Kết quả"}
  L -- "Succeeded" --> M["Toast 'Build xong 12.4s' + nút Run"]
  L -- "Failed" --> L1["Toast lỗi có hành động 'Xem lỗi' → Flow 4"]:::err
  M --> N["Run: F5 / nút Run"]
  N --> O{"Port đã khai báo bận?"}
  O -- "bận" --> O1["Cảnh báo trước khi start → Flow 3"]:::err
  O -- "rảnh" --> P["Running: card hiện chip :8080 ● live"]
  P --> Q{"Port lắng nghe được?"}
  Q -- "chưa, trong timeout" --> Q1["Chip 'đang chờ port…' spinner nhỏ"]
  Q1 --> Q
  Q -- "quá timeout" --> Q2["Cảnh báo 'process chạy nhưng chưa mở :8080' + xem log"]:::err
  Q -- "có" --> R["Chip :8080 click = Open ↗ · copy URL"]
  R --> S["Stop: Shift+F5 / nút Stop"]
  S --> T{"Process thoát êm trong grace period?"}
  T -- "có" --> U(["Stopped: StatusTag Cancelled/Succeeded theo exit, chip port biến mất"])
  T -- "không" --> T1["Nút 'Kill cả cây (3 process)' hiện ra, ConfirmDialog nêu hệ quả"]:::err --> U
  classDef err fill:#3b1219,stroke:#f85149,color:#ffd8d3
```

Điểm quyết định / lỗi cần thiết kế:
| Điểm | Thiết kế |
|---|---|
| Path sai/không đọc được | Validate inline khi blur; không đóng dialog; lý do (không tồn tại / không quyền / là file) |
| Detector không chắc | Chỉ **gợi ý** (AC1 FR-01), mặc định chưa tick action rủi ro (deploy/clean); tick các build/run |
| Build > 3s | Không chặn: Output tab mở sẵn, nút Build chuyển thành `Stop` (loading), `StatusTag` Running pulse |
| Run thành công nhưng port không lên | Phân biệt “process chạy” vs “port sẵn sàng” (readiness) — hiển thị 2 tầng |
| Stop không thoát | Escalation rõ ràng: Stop (SIGTERM/CTRL_BREAK) → sau grace → đề xuất Kill tree |
Click budget: Build/Run/Stop từ card = 1 click mỗi bước (S1).

---
## Flow 2 — Start workspace theo dependency  `[S3]`
Persona P1/P3. Ví dụ: `db → api → web`, `redis → api`, `worker` độc lập.

```mermaid
flowchart TD
  A(["Workspace Manager / header switcher"]) --> B["Chọn workspace"]
  B --> C["Thấy đồ thị phụ thuộc + bảng service<br/>mỗi service: StatusTag, port, thứ tự"]
  C --> D["Start All  ·  hoặc Start từng service / 'Start đến api'"]
  D --> E{"Pre-flight kiểm tra"}
  E -- "thiếu env required / action chưa cấu hình" --> E1["Danh sách vấn đề + Fix links<br/>nút 'Bỏ qua service này' / Hủy"]:::err
  E -- "port conflict dự kiến" --> E2["Cảnh báo gộp + gợi ý port → Flow 3"]:::err
  E -- "OK" --> F["Hiển thị kế hoạch: tầng 1 db,redis ∥ → tầng 2 api → tầng 3 web,worker ∥"]
  E1 --> F
  E2 --> F
  F --> G["Tầng N start song song độc lập"]
  G --> H{"Service sẵn sàng?<br/>readiness: port / HTTP health / log regex"}
  H -- "đợi" --> H1["Row: Starting + 'chờ health 12s/60s'"]
  H1 --> H
  H -- "ready" --> I{"Còn tầng sau?"}
  I -- "có" --> G
  I -- "không" --> J(["Toast 'Workspace sẵn sàng 5/5' · mở URL chính"])
  H -- "timeout/exit lỗi" --> K["Service đó Failed; các service phụ thuộc → 'Blocked'<br/>service đã lên vẫn Running — AC2 FR-08"]:::err
  K --> L{"Người dùng chọn"}
  L -- "Retry service" --> G
  L -- "Bỏ qua & tiếp tục phần độc lập" --> G
  L -- "Stop all" --> M
  L -- "Xem log" --> N["Output của service lỗi → Flow 4"]
  J --> M["Stop All: ngược thứ tự topo, web trước, db sau"]
  M --> O(["Mọi service Stopped; process đã dọn"])
  classDef err fill:#3b1219,stroke:#f85149,color:#ffd8d3
```

Điểm thiết kế:
| Điểm | Thiết kế |
|---|---|
| Hiểu thứ tự | Đồ thị (DepGraph) tô màu theo state + cột “Tầng” trong bảng; hover node → highlight phụ thuộc |
| Lỗi một phần | Không rollback ngầm; trạng thái `Blocked` (xám + icon khóa + tooltip “chờ db”); banner tóm tắt “3 chạy, 1 lỗi, 1 bị chặn” |
| Hủy giữa chừng | Nút `Stop` thay `Start All` khi đang chạy; Stop = ngược thứ tự, có preview “sẽ dừng 5 service” |
| Readiness | Hiển thị loại check + đếm ngược timeout; có thể đánh dấu “coi như ready” thủ công (có confirm) |
| Idempotent | Start All khi đã có service chạy: bỏ qua service Running, nói rõ “bỏ qua 2 đã chạy” |

---
## Flow 3 — Xử lý port conflict  `[S5]`
Kích hoạt từ: Run action, Start workspace, hoặc banner trong Port Manager.

```mermaid
flowchart TD
  A(["Người dùng Run/Start"]) --> B{"Backend pre-check port"}
  B -- "rảnh" --> Z(["Chạy bình thường"])
  B -- "bận" --> C["Dialog nhẹ/Popconfirm lớn tại chỗ<br/>'Port 8080 đang bị node PID 4120 chiếm'"]
  C --> D{"Chủ sở hữu port là ai?"}
  D -- "managed process của DWP" --> E["Nút chính: 'Dừng process đó' <br/>nêu rõ project/execution; ConfirmDialog nếu khác project"]
  D -- "process ngoài quản lý" --> F["Hiện PID, tên, cmdline; KHÔNG có nút kill mặc định<br/>cần 'Tôi hiểu' + typed confirm — AC2 FR-04"]:::err
  C --> G["Gợi ý port thay thế: 8081, 8082… chọn nhanh<br/>chip có thể click"]
  C --> H["Hủy"]
  G --> G1{"Áp dụng thế nào?"}
  G1 -- "chỉ lần này" --> G2["Override port cho execution này<br/>cập nhật env PORT/args theo template"]
  G1 -- "lưu vào action" --> G3["Sửa Action Config port + toast Undo"]
  E --> I["Dừng process → verify port rảnh"]
  F --> I
  I --> J{"Port rảnh sau ≤3s?"}
  J -- "có" --> Z
  J -- "không" --> J1["Báo 'Port vẫn bị giữ' (TIME_WAIT/ process khác)<br/>→ gợi ý port khác"]:::err --> G
  G2 --> Z
  G3 --> Z
  H --> Y(["Không chạy; trạng thái giữ nguyên"])
  classDef err fill:#3b1219,stroke:#f85149,color:#ffd8d3
```

Điểm thiết kế:
| Điểm | Thiết kế |
|---|---|
| Phát hiện sớm | Pre-check khi mở Action Config (badge cảnh báo cạnh ô port), khi Start; Port Manager hiển thị conflict badge đỏ + status bar count |
| Phân biệt managed/ngoài | Cột “Quản lý bởi DWP” + icon; hành động cho process ngoài luôn có friction cao hơn |
| Mặc định an toàn | Nút primary là **đổi port** (không phá hủy) nếu chủ là process ngoài; là **dừng process** nếu là chính project đó (re-run) |
| Hoàn tác | Đổi port lưu vào action → undo toast 10s |
| Workspace | Gộp nhiều conflict thành 1 danh sách, giải quyết từng dòng |

---
## Flow 4 — Debug execution fail bằng output/search  `[S4]`
Điểm vào: toast “Failed — Xem lỗi”, bảng Executions (lọc `Failed`), Overview “Failed gần đây”, Project Detail.

```mermaid
flowchart TD
  A(["Toast 'build failed exit 1' / Overview Failed"]) --> B["Execution Center mở sẵn execution<br/>OutputViewer auto-scroll tới LỖI ĐẦU TIÊN<br/>dòng đỏ + gutter marker"]
  B --> C["Header chi tiết: exit code, duration, lệnh thật, cwd, env snapshot ẩn secret"]
  C --> D{"Đủ thông tin chưa?"}
  D -- "có" --> E["Sửa nguyên nhân bên ngoài<br/>vd. mở file/sửa env/mở terminal tại cwd"]
  D -- "chưa" --> F["Ctrl+F: search/regex trong output<br/>đếm 'n kết quả' ↑↓ nhảy, highlight; filter 'chỉ stderr / level ≥ error'"]
  F --> G{"Tìm thấy?"}
  G -- "không" --> G1["Empty search: 'Không có kết quả' + gợi ý bỏ regex/ đổi filter"]
  G1 --> F
  G -- "có" --> H["Chọn dòng → 'Sao chép' / 'Link tới dòng' / 'Mở ngữ cảnh ±20 dòng'"]
  H --> D
  E --> I{"Cần so sánh?"}
  I -- "'lần chạy trước thành công'" --> I1["Chọn execution trước → so sánh duration/exit/env diff"]
  I -- "không" --> J
  I1 --> J["Re-run: 'Chạy lại' giữ cấu hình / 'Chạy lại với override…'"]
  J --> K{"Kết quả"}
  K -- "Succeeded" --> L(["Toast ok + đóng thông báo lỗi liên quan"])
  K -- "Failed" --> B
  B --> M{"Output quá lớn / bị cắt?"}
  M -- "có" --> M1["Banner 'Đã cắt N dòng đầu (retention)' + Tải toàn bộ"]:::err
  M -- "không" --> C
  classDef err fill:#3b1219,stroke:#f85149,color:#ffd8d3
```

Điểm thiết kế:
| Điểm | Thiết kế |
|---|---|
| Đến đúng chỗ | Mặc định cuộn tới lỗi đầu tiên (heuristic: stderr, `error`, `exception`, `FAILED`, dòng ngay trước exit); nút “Đầu / Lỗi trước / Lỗi sau / Cuối” |
| Search | Fuzzy + regex toggle + case; kết quả đếm; không freeze với 1M dòng (search ở backend/worker, trả về chỉ số dòng) |
| Pause | Đang Running: Pause/Resume autoscroll; chỉ thị “n dòng mới” thay vì nhảy khung |
| Ngữ cảnh | “Env tại thời điểm chạy”, lệnh thật đã resolve; copy 1 click |
| Phục hồi | Re-run giữ nguyên snapshot hoặc dùng cấu hình hiện tại (chọn rõ ràng); không tự re-run |
| Dữ liệu cắt | Nói thật về retention; không làm như đủ |

---
## Flow 5 — Git commit an toàn  `[S6]`
Persona P2. Điểm vào: Repository Manager hoặc Project Detail › Git.

```mermaid
flowchart TD
  A(["Repository Manager > Changes"]) --> B["Refresh status tự động<br/>nhóm: Staged / Changes / Untracked / Conflicts"]
  B --> C{"Có conflict / đang rebase-merge?"}
  C -- "có" --> C1["Banner chặn commit thường:<br/>'Đang merge: giải quyết n file' → mở file conflict"]:::err
  C -- "không" --> D["Chọn file → Diff viewer split/unified<br/>checkbox stage từng file / hunk"]
  D --> E["Stage: nút/phím 's'; Unstage 'u'"]
  E --> F{"Quét an toàn trước commit"}
  F -- "có file nghi secret (.env, *.pem, key pattern)" --> F1["Cảnh báo cụ thể file+dòng<br/>'Bỏ stage' (mặc định) / 'Vẫn commit' cần xác nhận"]:::err
  F -- "file rất lớn / binary" --> F2["Cảnh báo nhẹ: 'đ 120MB' + bỏ stage"]:::err
  F -- "sạch" --> G
  F1 --> G
  F2 --> G
  G["Ô message: gợi ý từ branch/ticket; đếm ký tự dòng 1 ≤72<br/>preview: '3 file, +45 −12' · nhánh hiện tại"] --> H{"Đang ở nhánh bảo vệ main/master?"}
  H -- "có" --> H1["Cảnh báo 'Bạn đang commit thẳng lên main' + tạo nhánh mới (gợi ý)"]:::err
  H -- "không" --> I
  H1 --> I["Commit: Ctrl+Enter"]
  I --> J{"Hook pre-commit/ lỗi?"}
  J -- "fail" --> J1["Hiện output hook trong panel + giữ message đã gõ + giữ staged"]:::err
  J -- "ok" --> K["Toast 'Commit a1b2c3d' + Undo (reset --soft HEAD~1) 10s"]
  K --> L{"Push?"}
  L -- "ahead>0" --> M["Nút 'Push (1)' ; nếu behind>0 → 'Pull trước' với cảnh báo<br/>force push bị chặn/typed confirm"]
  L -- "thôi" --> N(["Xong"])
  M --> N
  A --> P["Thao tác phá hủy: Discard / reset --hard / clean / delete branch"]
  P --> Q["ConfirmDialog nêu hệ quả: 'Sẽ mất 7 thay đổi trong 4 file (liệt kê)'"]
  Q --> R{"Typed confirm cho không hoàn tác"}
  R -- "tên branch/'DISCARD'" --> S["Tự tạo stash/backup ref trước khi chạy + toast 'Khôi phục' "]
  R -- "hủy" --> N
  classDef err fill:#3b1219,stroke:#f85149,color:#ffd8d3
```

Điểm thiết kế:
| Điểm | Thiết kế |
|---|---|
| Không mất dữ liệu âm thầm (AC2 FR-06) | Mọi thao tác phá hủy tự backup (stash/ref) rồi mới chạy, hiển thị cách khôi phục |
| Phát hiện secret | Cảnh báo (không chặn cứng); nhớ lựa chọn theo file (allowlist) |
| Phản hồi thao tác chậm | Nút loading + Output/Tasks; pull/push hiển thị tiến độ trong Tasks |
| Hook fail | Không mất message, không mất staging |
| Phím tắt | `s` stage, `u` unstage, `Ctrl+Enter` commit, `Ctrl+Shift+P` push (chỉ khi focus vùng Git) |
| Force/ lịch sử | Force push, rebase, amend commit đã push: cảnh báo riêng + typed confirm |

---
## Ma trận tổng hợp lỗi & cách phục hồi (rút gọn)
| Lỗi | Hiển thị | Phục hồi 1-click |
|---|---|---|
| Mất kết nối backend/WS | Banner trên cùng + status bar `⟳ reconnecting`; dữ liệu mờ, hành động bị disable với tooltip | Tự retry (backoff), nút “Thử lại ngay” |
| Backend restart, process còn | `Orphan` banner ở Process Manager | “Adopt lại” / “Kill orphan” (confirm) |
| Shell/Docker thiếu | Profile `unavailable` + lý do | Link cài đặt / chọn profile khác |
| Quyền truy cập/ path traversal | Inline error cụ thể | Chọn lại đường dẫn |
| Output quá lớn | Banner cắt/retention | Tải về toàn bộ |
