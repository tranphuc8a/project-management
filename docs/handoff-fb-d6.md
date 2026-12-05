# Bàn giao FB-D6: Workspace DAG — tổng kết P0 (D0–D6)

Nhánh `feat/portal-feedback-r3`. Không thêm dependency ngoài `@xyflow/react` (đã được duyệt, commit `97efb4a`). Chưa push: người dùng tự push khi Ubuntu và Windows đều ổn. Thiết kế: `docs/design/15-workspace-dag.md` (Phụ lục C = tiến độ). Hợp đồng API: `docs/17`. Báo cáo cổng UX: `docs/ux-reviews/workspace-dag.md`.

## Đã xong (toàn bộ P0)

- **D0** cài `@xyflow/react` 13.0.3, chunk canvas lazy ~89 KB gzip, layout tự viết đạt ngưỡng nên không cần dagre. Bundle ban đầu vẫn trong ngân sách (`npm run check:bundle`).
- **D1** contract + migration `0012-workspace-dag.sql` (chỉ cộng; có `rollback/0012-down.sql`, test up→down→up) + lõi đồ thị (`core/workspaces/dag.ts`, vector dùng chung).
- **D2** scheduler theo sự kiện (điều kiện cạnh, retry/backoff, timeout, `fail_fast`, `onError`, phạm vi, `maxConcurrency`), run lưu DB, `recoverOnStartup` (run đang chạy → `failed`/`INTERRUPTED`), realtime delta.
- **D3** canvas Chạy/Xem: realtime theo node, điều hướng bàn phím theo topology, `aria-live`, 200 node chỉ render phần nhìn thấy.
- **D4** canvas Sửa: palette, nối cạnh (chuột + phím `C`), kiểm vòng tức thời, undo/redo, lưu theo `baseRevision` + hộp STALE, khóa khi run active.
- **D5** panel chi tiết node (Tổng quan/Lần thử/Log), menu hành động theo ma trận trạng thái, xác nhận có liệt kê node bị ảnh hưởng, Retry node lỗi / cả đồ thị.
- **D6** (đợt này):
  - Tab **Canvas là mặc định từ 768 px** (dưới đó là Danh sách; URL `?tab=` và lựa chọn đã nhớ vẫn thắng).
  - Cờ **`DWP_WORKSPACE_DAG`** (mặc định bật; `0/false/off/no` tắt) đi qua `/api/v1/health` → `data.flags.workspaceDag`; web ẩn tab Canvas khi tắt, tab Danh sách là toàn bộ UI đồ thị. Server/mock không có `flags` được coi là bật.
  - Chế độ Sửa: giải thích vì sao menu chạy/`R` tắt (ghi chú + live region); cửa sổ hẹp lại dưới 768 px giữa chừng: không có thay đổi thì tự về Chạy/Xem, có thay đổi chưa lưu thì **giữ nguyên bản nháp** kèm thông báo (Lưu/Hủy vẫn dùng được).
  - `fitView` đã có lề thật (`'10%'`; ở React Flow 13 số = px nên 0,12 trước đây là 0 px).
  - Kéo-thả từ palette vào canvas (thẻ đặt đúng chỗ thả, snap lưới 8 px, không fit lại làm nhảy khung nhìn).
  - Tab **Cấu hình** ở panel chi tiết (đọc cấu hình node; nút "Sửa node này" mở chế độ Sửa và chọn node, tắt kèm lý do khi đang chạy/hẹp).
  - Dọn 19 khóa `wsdag.*` chết + test `test/i18n/wsdag-keys.test.ts` (mọi khóa phải được dùng).
  - e2e đi trọn kịch bản người dùng trên server thật (`workspace-dag-flow-real.spec.ts`); test server restart giữa run (`routes.test.ts`).

## Chưa làm (P1/P2, theo `docs/design/15` mục 6)

- **FB-D7 (P1):** dry-run/plan ("xem trước"), import/export JSON, timeline/Gantt, so sánh hai run, thông báo theo node (module notifications hiện chỉ theo cả run).
- **FB-D8 (P1/P2):** readiness theo cổng TCP, node loại Workflow (cần dựng lại bảng `workspace_members`), template/nhóm thu gọn.
- Còn nợ nhỏ ở D5: "Chạy action khác" ad-hoc từ UI, Retry nhánh cho nhiều node một lúc từ panel; export PNG/SVG canvas; lịch chạy; tạm dừng/chạy từng bước.
- `workspaces.changed.revision` chưa phát trong realtime `change:'graph'` (UI vẫn phát hiện lệch bằng 409 `WORKSPACE_GRAPH_STALE` khi lưu).

## Cần người kiểm tay (không tự động hóa được ở sandbox)

- Trình đọc màn hình thật (NVDA trên Windows, Orca trên Ubuntu): đọc node, cạnh, live region, hộp xác nhận, ghi chú "menu chạy thuộc chế độ Chạy".
- Cảm ứng thật (tay cầm 24 px, nút ⋯, kéo-nối cạnh, kéo thả chip palette; HTML5 drag-and-drop **không** có trên nhiều trình duyệt cảm ứng: đã có nút "Thêm vào canvas" thay thế).
- Kéo cạnh trên đồ thị lớn (≥200 node) bằng chuột thật và cảm nhận độ mượt.
- 409 thật khi hai tab cùng sửa (STALE) và khi sửa lúc run đang chạy (BUSY) — đã có test tự động ở mức API và mock, chưa có hai người dùng thật.
- Windows: chạy lại e2e workspace-dag-\* và `workspaces-workflows*` (đường dẫn, shell).

## Test và lệnh

- vitest (từ gốc repo): `npx vitest run apps/web` và `npx vitest run apps/server packages`; server `test/health-flags.test.ts` (cờ).
- e2e (cổng riêng, bundle production cho nhanh; build trước):
  `npm run build -w @dwp/web && PLAYWRIGHT_CHANNEL=chrome DWP_E2E_PREVIEW=1 DWP_WEB_PORT=5446 DWP_PORT=8066 npx playwright test --config apps/web/playwright.config.ts workspace-dag workspaces-workflows --workers 1 --output <thư mục riêng>`
- Ảnh chụp báo cáo UX: đặt `DWP_SHOTS_DIR=<thư mục>` khi chạy `workspace-dag-final`.
- Đo 200 node: dòng `DAG200` in ra từ `workspace-dag-canvas.spec.ts` ("renders only what is visible…").

## Lưu ý khi gộp

- `WorkspaceCanvas.tsx`, `NodeCard.tsx`, `WorkspaceDetailScreen.tsx` và hai `i18n/locales/*/index.ts` dùng chung với D4/D5: các hunk D6 đã commit riêng.
- FB-E đang sửa design-system/ListView/grid card, `start.sh`, `scripts/dev.mjs`: D6 không đụng. `apps/web/playwright.fbe.config.ts` là của FB-E.
- Số migration 0012 đánh theo nhánh này: khi gộp với nhánh khác kiểm tra trùng số.
