# UX gate — Workspace DAG (FB-D6, 2026-12-05)

Phạm vi: tab **Canvas** của màn `/workspaces/:id` ở ba chế độ (Chạy/Xem, Sửa, panel chi tiết node), tab **Danh sách** là đường thay thế. Thiết kế: `docs/design/15-workspace-dag.md`. Bàn giao: `docs/handoff-fb-d6.md`.

Bằng chứng: ảnh `docs/ux-reviews/assets/workspace-dag/` (jpg nén, 13 ảnh + 1 ảnh forced-colors); e2e mock `workspace-dag-{canvas,edit,detail,final}.spec.ts`; e2e server thật `workspace-dag-detail-real.spec.ts`, `workspace-dag-flow-real.spec.ts`; vitest; số đo ở mục 3.

Điều kiện đo: Chrome (`PLAYWRIGHT_CHANNEL=chrome`), bản build production qua `DWP_E2E_PREVIEW=1`, 1 worker, máy 4 nhân dùng chung với các agent khác (tải trung bình **2–4/4 nhân** lúc đo; không có máy rảnh hoàn toàn). Số liệu thời gian vì thế là cận trên, chỉ để so sánh.

## 1. Kết luận

**ĐẠT có điều kiện.** Mọi tiêu chí chức năng và a11y tự động đạt; hai tiêu chí hiệu năng/thiết kế chưa đạt hoàn toàn (mục 3 và 2.3) và bốn việc phải kiểm bằng tay (mục 5). Không có lỗi chặn.

## 2. Tiêu chí từ `docs/design/15`

### 2.1 Mặc định, cờ, phạm vi D6 (mục 0, 2.7.6, WP FB-D6)

| #   | Tiêu chí                                                    | Kết quả | Bằng chứng / số đo                                                                                                                                                                                                       |
| --- | ----------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Tab Canvas là mặc định từ 768 px; dưới đó là Danh sách      | Đạt     | e2e `opens on the canvas from 768 px and on the list below…`: 1280 → Canvas, 390 → Danh sách; `?tab=` và giá trị đã nhớ thắng mặc định; vitest `use-graph-tab` có ca 767/768                                             |
| 2   | Cờ `DWP_WORKSPACE_DAG` (mặc định bật) ẩn tab Canvas khi tắt | Đạt     | server `health-flags.test.ts` (4 ca: bật mặc định, `0/false/off/no`, giá trị sai báo lỗi); e2e `DWP_WORKSPACE_DAG=0 removes the Canvas tab…`; mock/server cũ không có `flags` vẫn là bật                                 |
| 3   | Test cũ phụ thuộc tab mặc định vẫn đạt                      | Đạt     | `workspaces-workflows` (mock + real) chuyển sang `?tab=list`; hành vi không đổi; `bottom-panel` chỉ kiểm URL, không phải sửa                                                                                             |
| 4   | Chế độ Sửa nói vì sao menu chạy / `R` tắt                   | Đạt     | e2e `while editing, the run menu and R say they belong to the Run mode`: ghi chú `dag-edit-runonly` + live region, menu không mở                                                                                         |
| 5   | Cửa sổ hẹp dưới 768 px giữa lúc Sửa không mất bản nháp      | Đạt     | e2e: sạch → tự về Chạy/Xem (có thông báo); có thay đổi → vẫn ở Sửa, `dag-edit-narrow`, Lưu/Hủy dùng được, rộng lại thì thông báo mất và bản nháp còn                                                                     |
| 6   | `fitView` để lề, tay cầm không sát mép                      | Đạt     | e2e: khoảng cách từ mép khung tới thẻ/tay cầm ≥ 12 px ở 1280, 1000, 390 (trước đây 0 px vì số ở React Flow 13 là px)                                                                                                     |
| 7   | Kéo-thả chip từ palette                                     | Đạt     | e2e: thả → 1 thẻ mới, tâm lệch ≤ 24 px so với điểm thả (snap lưới 8 px), khung nhìn không nhảy; vitest `edit-canvas.test.ts` (đọc/ghi MIME, dữ liệu hỏng bị bỏ). Nút "Thêm vào canvas" vẫn là đường cho bàn phím/cảm ứng |
| 8   | Tab "Cấu hình" ở panel chi tiết                             | Đạt     | e2e: hiện nhãn, readiness, timeout, retry, trạng thái bật; "Sửa node này" mở chế độ Sửa và chọn node; tắt kèm lý do khi run đang chạy                                                                                    |
| 9   | i18n `wsdag.*` đủ vi/en, không khóa thừa                    | Đạt     | `check:i18n` = 0; `test/i18n/wsdag-keys.test.ts` bắt khóa không dùng; đã gỡ 19 khóa chết                                                                                                                                 |
| 10  | Không thêm dependency                                       | Đạt     | không đổi `package.json`/lockfile ở FB-D6                                                                                                                                                                                |

### 2.2 A11y (mục 5.6)

| Tiêu chí                                                               | Kết quả       | Bằng chứng                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Một tab-stop cho cả canvas; mũi tên đi theo topology                   | Đạt           | e2e D3 `keyboard: one tab stop, arrows follow the dependencies…`                                                                                                                                       |
| Tên đọc được của node/cạnh, `aria-live` polite/assertive               | Đạt           | e2e D3 `a node changes state within a second…, a failure is announced at once`; D4/D5 thêm thông báo cho nối bằng phím, hành động, 409                                                                 |
| axe không có lỗi serious/critical, dark và light                       | Đạt           | ma trận mới `workspace-dag-final`: dark/light × 1280/390 × (Chạy/Xem, panel chi tiết, Sửa [chỉ 1280; 390 là khóa]) = 4 ca xanh; thêm `workspace-dag-canvas` dark/light, `workspaces-workflows` ma trận |
| Không tràn ngang                                                       | Đạt           | cùng các ca trên (`expectNoHorizontalOverflow`) ở 1280 và 390                                                                                                                                          |
| Không dựa vào màu; `forced-colors`                                     | Đạt (tự động) | e2e `forced colors…`: thẻ có viền, thẻ chọn có outline, cạnh có màu hệ thống (không biến mất); ảnh `forced-colors-1280.jpg`. Kiểm bằng Windows High Contrast thật: mục 5                               |
| `prefers-reduced-motion`                                               | Đạt (tự động) | e2e `reduced motion…`: không có animation đang chạy trong `.dwp-dag`; fit/zoom dùng `duration: 0`                                                                                                      |
| Mục tiêu cảm ứng ≥ 24 px (tay cầm 24 px, to hơn khi `pointer: coarse`) | Chưa kiểm     | có CSS `@media (pointer: coarse)`; chưa có cảm ứng thật: mục 5                                                                                                                                         |
| Trình đọc màn hình thật (NVDA/Orca)                                    | **Chưa kiểm** | cần người: mục 5                                                                                                                                                                                       |

### 2.3 Responsive (mục 5.7)

| Rộng      | Thiết kế                                      | Thực tế và kết quả                                                                                                                                                                           |
| --------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ≥ 1280    | Palette + Canvas + Panel cùng hiện            | Đạt (ảnh `view-*-1280`, `edit-*-1280`, `detail-config-1280`)                                                                                                                                 |
| 1024–1279 | Palette thành popover; panel gập mặc định     | **Không theo thiết kế**: palette luôn nằm trong trang; bố cục dùng container query 900 px (canvas + panel cạnh nhau, hẹp hơn thì panel xếp dưới). Dùng được, fit margin đạt ở 1000 px. Nợ UX |
| 768–1023  | Panel = Drawer; Sửa vẫn dùng được             | **Không theo thiết kế** (panel xếp dưới canvas, không Drawer); Sửa vẫn dùng được khi bề rộng vùng canvas ≥ 768 px. Nợ UX                                                                     |
| < 768     | Chỉ xem/Chạy, có thông báo, Sửa tắt kèm lý do | Đạt: ghi chú chỉ-xem, công tắc Sửa khóa kèm lý do, thẻ không kéo được, không tràn ngang (ảnh `view-*-390`, `detail-*-390`, `list-default-390`)                                               |

### 2.4 Chức năng và tích hợp

| Tiêu chí                                                                                                                                          | Kết quả | Bằng chứng                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kịch bản người dùng trên server thật: tạo workspace + 3 project, vẽ DAG, lưu, chạy, node lỗi (retry), xem chi tiết, Retry từ node lỗi, thành công | Đạt     | `workspace-dag-flow-real.spec.ts` (12,5 s): vẽ bằng palette + phím `C`, retry 2 lần, `retries_exhausted`, seed `blocked`, tab "Lần thử" thấy Lần 1/Lần 2, "Thử lại các node lỗi (1)" → run mới `resumeOf`, `completed`; run 1 vẫn đọc lại đúng từ DB |
| Node thao tác thật: thử lại từ node lỗi, Mark success, Skip                                                                                       | Đạt     | `workspace-dag-detail-real.spec.ts` (3)                                                                                                                                                                                                              |
| Run lưu bền qua restart backend (`INTERRUPTED`)                                                                                                   | Đạt     | server `routes.test.ts` "a backend restart in the middle of a run": run → `failed`, node đang chờ → `skipped` (`interrupted`), node đang chạy giữ `interrupted`, `activeRunId` null. Không có e2e trình duyệt cho restart                            |
| Migration 0012 up → down → up                                                                                                                     | Đạt     | storage 137 test xanh (gồm test migration 0012 up→down→up)                                                                                                                                                                                           |
| Bundle                                                                                                                                            | Đạt     | `npm run build -w @dwp/web && npm run check:bundle`: "Bundle within budget"; chunk canvas **89,5 KB gzip** (258,9 KB raw), `edit-ui` **4,7 KB gzip**; initial 538,4 KB gzip                                                                          |

## 3. Hiệu năng 200 node (mục 5.9)

Fixture: đồ thị phân tầng 10 × 20 = 200 node / 380 cạnh. Tải máy lúc đo: load average 2,1–3,0 trên 4 nhân (agent khác đang chạy). Mỗi số là khoảng của 3 lần chạy.

| Chỉ số                                                              | Ngưỡng                                              | Đo được                                                                                   | Kết quả                                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Từ bấm tab Canvas đến thẻ đầu tiên (gồm tải chunk lazy)             | ≤ 1,0 s trung vị; ≤ 1,5 s p95                       | **0,94 / 0,99 / 0,99 s** (n = 3)                                                          | Đạt sát ngưỡng (p95 chưa đủ mẫu để nói). Lần đo D3 trên máy tải 13/4: ≈ 11 s                                                          |
| Số node trong DOM ở zoom 100%                                       | ≤ 80                                                | **24**                                                                                    | Đạt. (Vừa khung toàn đồ thị: 200 vì cả 200 đều nằm trong khung, đã giảm chi tiết)                                                     |
| Burst 200 delta (mọi node chuyển `running`) → mọi thẻ đổi trong DOM | ≤ 1 s cho cả luồng (SC-003); ≤ 250 ms p95 mỗi delta | **1,54–1,63 s** cho cả burst; CPU main thread **1,9–2,0 s**; long task tổng **0,6–0,8 s** | **Chưa đạt** ngưỡng 1 s cho burst 200 trên máy tải; chưa đo riêng độ trễ p95 một delta. D3 (tải 13/4): ≈ 5 s CPU, tức đã giảm 2,5 lần |
| Pan/zoom                                                            | ≥ 45 fps trung vị                                   | rAF rảnh **45–56 fps**                                                                    | Đạt sát ngưỡng (đo khung rAF khi rảnh, không phải khi kéo)                                                                            |
| Layout tự viết 200 node                                             | ≤ 50 ms; giao cắt ≤ 1,3× dagre                      | **trung vị 2,0 ms** (tối đa 5,9 ms/15 lần); 171 giao cắt so với 323 khi chưa sắp          | Đạt về thời gian. Không so dagre (không cài thêm thư viện)                                                                            |
| Không có lỗi runtime trong lúc đo                                   | 0                                                   | 0                                                                                         | Đạt                                                                                                                                   |
| Bộ nhớ sau 10 phút + 5.000 delta, tick scheduler server ≤ 20 ms     | —                                                   | **Chưa đo**                                                                               | Chưa đo (scheduler dùng timer theo sự kiện; test 200 node `maxConcurrency` 8 xanh)                                                    |

Spec chỉ khóa các ngưỡng "sập" (first paint < 45 s, CPU burst < 20 s, fps > 3) vì số tuyệt đối phụ thuộc máy; các số trên để theo dõi. Cần đo lại trên máy rảnh trước khi khóa ngưỡng thật.

## 4. Ảnh chụp (`docs/ux-reviews/assets/workspace-dag/`)

| Ảnh                                  | Nội dung                                                   |
| ------------------------------------ | ---------------------------------------------------------- |
| `canvas-default-1280.jpg`            | Mở màn Workspace lần đầu: tab Canvas là mặc định           |
| `list-default-390.jpg`               | Ở 390 px mặc định là tab Danh sách                         |
| `view-{dark,light}-{1280,390}.jpg`   | Chế độ Chạy/Xem (có node đang chạy, thành công, lỗi)       |
| `detail-{dark,light}-{1280,390}.jpg` | Panel chi tiết node lỗi (lần thử, hành động)               |
| `detail-config-1280.jpg`             | Tab "Cấu hình" của panel chi tiết                          |
| `edit-{dark,light}-1280.jpg`         | Chế độ Sửa: palette (có chip kéo), canvas có lề, inspector |
| `forced-colors-1280.jpg`             | Canvas khi `forced-colors: active`                         |

## 5. Việc phải kiểm bằng tay (không tự động hóa được ở đây)

1. **NVDA (Windows) và Orca (Ubuntu):** tab vào canvas → đọc tên node ("api, project …, trạng thái …, phụ thuộc vào …"); mũi tên đổi node và được đọc; live region đọc lỗi node/kết thúc run ngay, gom chuyển trạng thái; chế độ Sửa: phím `C` nối cạnh, đích gây vòng bị bỏ qua và được thông báo; hộp xác nhận Skip/Mark success/Hủy run (focus giữ trong hộp, trả về nút mở); ghi chú "menu chạy thuộc chế độ Chạy"; thông báo "hẹp lại, giữ bản nháp".
2. **Cảm ứng thật** (điện thoại/máy tính bảng): chụm/kéo canvas, tay cầm ≥ 24 px, nút ⋯ trên thẻ, kéo nối cạnh ở 768–1023 px, bấm "Thêm vào canvas" (kéo-thả HTML5 không có sẵn trên nhiều trình duyệt cảm ứng).
3. **Kéo cạnh trên đồ thị lớn (≥ 200 node) bằng chuột thật:** cảm nhận độ mượt khi kéo nối, snap lưới, kiểm vòng tức thời; đo thêm số lượt dựng lại.
4. **409 thật:** hai tab/hai người cùng sửa một workspace (`WORKSPACE_GRAPH_STALE` → hộp "ghi đè / tải lại") và sửa khi run đang chạy (`WORKSPACE_BUSY`); hiện chỉ có test mức API và mock.
5. **Windows High Contrast thật** (forced-colors) và thử cả `prefers-reduced-motion` ở hệ điều hành.
6. **Windows:** chạy lại e2e `workspace-dag-*` và `workspaces-workflows*` (đường dẫn, shell).

## 6. Rủi ro / backlog UX

- Chạy rộng các e2e khác để chắc không phá bố cục (`bottom-panel`, `layout*`, `truncate-table`, `list-views`, `card-geometry`, `i18n`, `workflows-list`, `monitoring-files-backup`): 215 xanh, **4 đỏ ngoài phạm vi Workspace** (đang là vùng FB-E/list frame): `list-views` "design system gallery: list and panel demos" dark/light (không thấy `Danh sách mẫu`), `list-views` AC-4 mật độ Projects, `monitoring-files-backup` "a notification pushed over the realtime topic…" (nội dung danh sách thông báo). Không liên quan tab Canvas.

- Bố cục 1024–1279 và 768–1023 chưa theo thiết kế 5.7 (palette popover, panel Drawer). Nợ UX-D1.
- Burst 200 delta cần ≤ 1 s trên máy rảnh; nếu vẫn vượt, xem gom delta theo `requestAnimationFrame` và render thẻ ngoài khung (UX-D2).
- Chưa có e2e trình duyệt cho restart backend giữa run (chỉ có test server); chưa đo bộ nhớ sau 10 phút (UX-D3).
- Kéo-thả HTML5 từ palette không thay thế được nút "Thêm vào canvas" trên cảm ứng (đã có nút).
- Danh sách việc P1 (dry-run, import/export, timeline, so sánh run, thông báo theo node, readiness TCP, node Workflow): `docs/handoff-fb-d6.md`.
