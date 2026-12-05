# Bàn giao FB-D7b-1: Workspace DAG — tab Timeline (Gantt + đường găng thật) và So sánh hai lần chạy

Nhánh `feat/terminal-pty-dag-p1`. Thiết kế: `docs/design/15-workspace-dag.md` (§5.1, §5.6, §5.8, §6 mục 5 và 7). Không thêm dependency, không đổi server/contract/DB: dữ liệu đã đủ (`GET /workspaces/:id/runs` trả `members[]` có `startedAt/endedAt/attempt/maxAttempts`). Mục ghi chú ngắn ở `docs/17`.

## Đã làm

- **Hai tab mới** cạnh Canvas/Danh sách: `?tab=timeline` và `?tab=compare` (`use-graph-tab.ts`: `GRAPH_TABS` thêm 2 giá trị; `WorkspaceDetailScreen.tsx`: 2 tab, nạp lazy qua `timeline/LazyTab.tsx` có Suspense + nút thử lại). Chunk riêng (`WorkspaceTimelineTab`, `WorkspaceCompareTab`, css) nên `check:bundle` vẫn xanh (initial 543,0 KB gzip, không đổi).
- **Mô hình thuần** (không DOM, có unit test):
  - `timeline/gantt-model.ts`: `buildGantt` (hàng theo thứ tự bắt đầu, độ lệch từ lúc run bắt đầu, node đang chạy kéo thanh tới "hiện tại", node chưa chạy vào danh sách `idle`), `realCriticalPath` (đường găng THẬT: từ node kết thúc muộn nhất đi ngược qua phụ thuộc "mở khóa" nó; `on_ready` tính theo lúc dep sẵn sàng/bắt đầu, điều kiện khác cần dep đã kết thúc; hòa thì lấy node bắt đầu muộn hơn), `waitMs` (chờ sau dep), `tickStep/tickMarks/formatOffset`, `pixelsPerMs/clampZoom/barBox`, `barStyleOf`.
  - `compare/compare-model.ts`: `diffRuns` (node mới/mất, đổi trạng thái, chênh thời lượng với ngưỡng 500 ms và 10 %, đổi số lần thử, đường găng hai run, tổng thời gian), `trendOf`.
- **Timeline** (`timeline/`): chọn run (ô `select`, đồng bộ với run của màn hình nên panel chi tiết node dùng đúng run), Gantt vẽ bằng CSS box (không thư viện): thanh theo node, nhãn trạng thái bằng chữ trong cột tên + trong thanh, kiểu nét (liền/gạch chéo/chấm/đứt/sọc) ngoài màu, viền dày + chữ "đường găng" cho node trên đường găng, lần thử "lần n/max" trong thanh, trục thời gian dính trên, cột tên dính trái, zoom ×1–×64 (nút, `+ - 0`, Ctrl+cuộn, giữ tâm khung nhìn), cuộn ngang/dọc, tooltip (hover/focus, Esc ẩn), roving tabindex (mũi tên lên/xuống, Home/End, Enter chọn). Dưới biểu đồ: khối "Đường găng thực tế" (danh sách + span/chạy/chờ), chú giải kiểu nét, **bảng văn bản tương đương** (cũng là cách dùng chính ở 390 px). Chọn thanh/dòng bảng mở `NodeDetailPanel` sẵn có (dùng chung `RunNodeStore`, tab tự nuôi store khi canvas chưa mở).
- **So sánh** (`compare/`): chọn run A (mốc) và B, nút đổi chỗ, tóm tắt (kết luận "B chậm/nhanh hơn A x", tổng thời gian, độ dài đường găng, số node chậm/nhanh/đổi trạng thái/mới/mất/không đổi), bảng theo node (trạng thái A/B, thời lượng A/B, chênh lệch, ghi chú bằng chữ kèm ▲▼), lọc "Chỉ hiện node khác biệt", node sắp theo mức quan trọng. Mặc định B = run mới nhất, A = run liền trước.
- i18n: chỉ file mới `wsdag-timeline.ts` (vi/en) + 1 dòng import và 1 dòng spread mỗi `index.ts`; test khóa `wsdag.*` vẫn xanh.
- a11y: axe 0 critical/serious dark+light (timeline có panel chi tiết mở, và compare), `forced-colors` (đường viền/Highlight), `prefers-reduced-motion` (tắt sọc chạy), 390 px không tràn ngang.

## Cách kiểm

- Vitest (gốc repo): `npx vitest run apps/web/test/workspaces/graph apps/web/test/i18n` (gồm `timeline/gantt-model.test.ts`, `compare/compare-model.test.ts`, `use-graph-tab.test.ts`).
- e2e mock: `npm run build -w @dwp/web && DWP_E2E_PREVIEW=1 DWP_PORT=7880 DWP_WEB_PORT=5280 PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts workspace-dag-timeline --workers 1`.
- Tay: mở workspace có ≥2 run, tab Timeline (đổi run, zoom, chọn thanh) và So sánh.

## Kết quả kiểm (Ubuntu, máy tải)

- vitest: `apps/web/test/workspaces/graph` + `test/i18n` 21 file / 250 test xanh; riêng 2 file mới 21 test.
- e2e `workspace-dag-timeline` (15 test, cổng 7880/5280, preview): 15 xanh ở lần chạy cuối. Lần đầu có 4 đỏ do lỗi thật, đã sửa: tên truy cập nút thanh không chứa chữ nhìn thấy (`label-content-name-mismatch`), `summary` nhỏ hơn 24 px (`target-size`), nhãn mốc cuối trục làm rộng vùng cuộn ở zoom ×1, kỳ vọng sai số node đổi trạng thái trong test.
- `npm run build -w @dwp/web && npm run check:bundle`: xanh. `tsc --noEmit -p apps/web`: không lỗi ngoài `tty` của TP-1. Prettier + eslint phạm vi + `check:i18n` = 0.

## Còn nợ / lưu ý

- Số đo từng lần thử (`attempts[]`) không có trong DTO run, chỉ có `attempt/maxAttempts`; thanh hiển thị "lần n/max" chứ không chia đoạn theo lần thử. Chi tiết từng lần vẫn ở tab Lần thử của panel node.
- Đường găng là xấp xỉ có chủ ý khi điều kiện `on_ready`: chỉ có `startedAt/endedAt`, không có "thời điểm sẵn sàng" thật; dùng lúc dep kết thúc (nếu trước khi node bắt đầu) hoặc lúc dep bắt đầu. Nếu sau này server lưu `readyAt`, chỉ cần đổi `gateOf`.
- Thanh của run đang chạy kéo theo đồng hồ 1 s (dùng chung bộ đếm `use-second-tick`); chưa có chế độ "theo dõi" tự cuộn tới thanh mới nhất.
- Chưa vẽ đường nối phụ thuộc giữa các thanh (chỉ đánh dấu đường găng và liệt kê node mở khóa trong tooltip/bảng); chưa export ảnh timeline; So sánh chưa có panel chi tiết node (chỉ bảng).
- Chưa kiểm tay: trình đọc màn hình thật (NVDA/Orca) với bảng và roving tabindex, cảm ứng thật cho cuộn/zoom (chỉ có nút zoom, chưa pinch), run rất dài (>2 giờ) và đồ thị ≥200 node (mọi hàng đều render, chưa ảo hóa).
- `WorkspaceDetailScreen.tsx` và hai `i18n/locales/*/index.ts` dùng chung với D7b-2 (`wsdag-notify`): các hunk của D7b-1 là import/spread `wsdagTimeline`, import `LazyTab`, hai tab mới.
