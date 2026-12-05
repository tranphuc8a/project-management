# Bàn giao FB-D7a: Workspace DAG — Xem trước (dry-run) và xuất/nhập JSON

Nhánh `feat/terminal-pty-dag-p1`. Thiết kế: `docs/design/15-workspace-dag.md` (§2.5.6, §2.8, §3.2, §6 mục 3–4). Hợp đồng API: `docs/17` (mục "Dry-run (plan) và xuất/nhập JSON"). Không thêm dependency, không đổi schema DB/migration.

## Đã làm

- **Core** `packages/core/src/workspaces/plan.ts`: `plan(graph, settings, scope, history, operation?)` thuần (start và stop), `medianDuration` (trung vị ≤20 mẫu, `null` nếu rỗng). Tái dùng `topologicalLayers`, `criticalPath`, `strongSubgraph`, `analyzeWorkspaceGraph`, `dependenciesOf/dependentsOf`; không làm trùng.
- **Contract** `workspace-dag.ts`: `WorkspacePlanRequestSchema/Dto`, `WorkspaceExportFileSchema`, `ImportWorkspaceRequestSchema`, `WorkspaceImportReportDto`, mã issue/warning.
- **Modules**: `service.plan()`, `exportWorkspace()`, `checkImport()`, `importWorkspace()`; `portable.ts` (`buildExport`, `planImport`, `normalizePath`).
- **Server**: `POST /workspaces/:id/plan`, `GET /workspaces/:id/export`, `POST /workspaces/import` (check/apply).
- **Web**: `graph/plan/` (`PlanButton`, `PlanDialog`, `plan-model`), `graph/portable/` (`PortableMenu`, `ImportDialog`, `portable-model`), gắn vào `RunBar`; api `planWorkspace`, `exportWorkspace`, `checkWorkspaceImport`, `applyWorkspaceImport`; i18n `wsdag-portable.ts` (vi/en, đăng ký trong hai `index.ts`).
- Nhập luôn tạo workspace MỚI (không ghi đè); trùng tên → issue `name_conflict`, bắt đổi tên. File không có env value, không có lịch sử, không có id CSDL.

## Cách kiểm

- Vitest (từ gốc repo): `npx vitest run packages/core/test/workspaces/plan.test.ts packages/modules/test/workspaces/portable.test.ts apps/server/test/workspaces/portable-routes.test.ts apps/web/test/workspaces/graph/portable apps/web/test/i18n`.
- e2e mock (cổng riêng): `DWP_PORT=7850 DWP_WEB_PORT=5250 PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts workspace-dag-portable --workers 1` (plan dialog, export tải file, import có project thiếu, axe dark/light, 390 px). Khi máy tải nặng, khởi động API/Vite trước vì `webServer` chỉ chờ 30 s.
- Tay: bấm **Xem trước** trên canvas; **Xuất / nhập → Xuất**, rồi nhập lại file đó (trùng tên → đổi tên), thử file thiếu project.

## Kết quả kiểm (Ubuntu, máy tải cao)

- vitest: core `plan.test.ts` 14, modules `portable.test.ts` 13, server `portable-routes.test.ts` 5, web `portable` + `i18n` 28: xanh.
- e2e `workspace-dag-portable` (11 test, cổng 7850/5250): 6 xanh ở lần chạy đầy đủ, 5 test còn lại (plan dialog x2, axe dark/light, 390 px) đỏ do lỗi thật (nhãn Radio, tương phản placeholder Select, tên truy cập menu) đã sửa; chạy lại riêng 5 test đó: xanh (exit 0). Một lần `ENOENT` ở thư mục trace là do hạ tầng, hết khi chạy lại.
- `tsc --noEmit -p apps/web`: chỉ còn lỗi `tty` của TP-1; prettier + eslint phạm vi + `check:i18n` = 0: sạch.

## Còn nợ / lưu ý

- Ước tính chỉ dùng execution `succeeded`; service chạy mãi (readiness `running`) thường không có lịch sử nên tổng `null`. Đây là chủ ý (không bịa số).
- Plan mô phỏng đợt theo `maxConcurrency` + thứ tự start, không mô phỏng readiness/retry/backoff; `stop` không ước tính.
- Menu Xuất/nhập đặt trong thanh Run của trang chi tiết (nhập tạo workspace mới rồi chuyển tới nó). Chưa có lối nhập từ màn danh sách workspace (`WorkspacesScreen` ngoài phạm vi D7a): có thể dùng lại `portable/PortableMenu`/`ImportDialog`.
- Chưa có: nhập "ghép vào workspace đang mở", chọn phạm vi (scope) trong dialog Xem trước (API đã hỗ trợ `scope`), xuất theo nhiều workspace, tích hợp backup (`docs/design/15` §2.8 vẫn là việc của D7 sau).
- `tsc` ở `packages/modules` và `apps/web` còn lỗi `tty` thiếu trong fixture test/`execution-dto` do việc TP-1 (executions) đang làm, không thuộc D7a.
