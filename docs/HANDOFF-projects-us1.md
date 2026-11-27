# HANDOFF — Projects (US1)

Tài liệu compact để phiên làm việc sau tiếp tục. Chi tiết UX: `docs/ux-reviews/projects.md`. Thiết kế: `docs/superpowers/specs/2026-11-25-projects-screens-design.md`; kế hoạch: `docs/superpowers/plans/`.

## 1. Mục tiêu và trạng thái

- Mục tiêu US1: quản lý project trong Developer Workspace Portal (liệt kê, import/phát hiện, chi tiết, Build/Run/Stop) trên shell + design system đã có.
- **T001–T018:** xong từ trước (nền tảng, contracts, storage, core/modules/host, API server).
- **T019–T022:** làm trong phiên này (client API web, màn hình Projects/Import/Detail, quick actions, e2e + UX gate).
- UX gate: PASS (xem `docs/ux-reviews/projects.md`). `docs/STATUS.md` và `specs/001-developer-workspace-portal/tasks.md` do người điều phối cập nhật.

## 2. File đã tạo/sửa (`git status --short`)

Sửa (M):

- `apps/server/src/http/errors.ts`, `apps/server/src/server.ts`, `apps/server/test/security/local-session.test.ts`
- `apps/web/e2e/foundation.spec.ts`, `apps/web/playwright.config.ts`
- `apps/web/src/App.tsx`, `main.tsx`, `shell/{AppShell.tsx,navigation.tsx,shell.css}`
- `apps/web/src/design-system/{CommandPalette,ConnectionIndicator,DesignSystemGallery,StatePanel,StatusTag,ThemeProvider}.tsx`, `component-specs.ts`, `global.css`, `index.ts`, `theme.ts`
- `docs/04-api-contract.md`, `docs/05-uiux-spec.md`, `docs/STATUS.md`, `docs/design/02-information-architecture.md`
- `docs/ux-reviews/assets/t013/{dark,light}-{1024,768}.png`
- `packages/contracts/src/index.ts`, `packages/core/src/index.ts`, `packages/host/src/{host,index}.ts`, `packages/modules/src/index.ts`, `packages/storage/src/index.ts`, `packages/storage/test/migrations.test.ts`
- `specs/001-developer-workspace-portal/tasks.md`

Mới (??):

- Server: `apps/server/src/http/{project-errors,validation}.ts`, `apps/server/src/routes/{actions,detect,projects}.ts`, `apps/server/test/projects/`
- Web: `apps/web/src/api/`, `apps/web/src/screens/`, `apps/web/test/`, `apps/web/e2e/projects.spec.ts`
- Packages: `packages/contracts/src/projects.ts`, `packages/core/src/projects/`, `packages/core/test/`, `packages/host/src/process/`, `packages/modules/src/{executions,projects}/`, `packages/modules/test/`, `packages/storage/src/migrations/0002-projects.sql`, `packages/storage/src/repositories/`, `packages/storage/test/projects/`
- Docs: `docs/superpowers/plans/`, `docs/superpowers/specs/2026-11-25-projects-screens-design.md`, `docs/ux-reviews/projects.md`, `docs/ux-reviews/t013-foundation.md`, `docs/ux-reviews/assets/projects/` (24 ảnh), `docs/ux-reviews/assets/t013/gallery-dark-1280.png`, `docs/HANDOFF-projects-us1.md`
- `.codegraph/` (chỉ mục CodeGraph, không phải sản phẩm)

## 3. Kiến trúc web

- `apps/web/src/api/client.ts`: client HTTP; khi gặp 401 thì bootstrap session local rồi **thử lại đúng 1 lần**.
- `apps/web/src/api/projects.ts`: hàm gọi API (`listProjects`, `getProject`, `listActions`, `listModules`, `deleteProjectRecord`...) và `projectKeys` cho React Query.
- `apps/web/src/screens/projects/`:
  - `ProjectsRoutes.tsx`: ánh xạ `/projects`, `/projects/import`, `/projects/:id` sang màn hình.
  - `ProjectsScreen.tsx`: listing (tìm kiếm, lọc, sắp xếp, nhóm, sao/ghim, archive).
  - `ProjectImportScreen.tsx`: nhập đường dẫn, phát hiện, suggestion, tạo thủ công (ManualCreate).
  - `ProjectDetailScreen.tsx`: chi tiết, ActionsPanel/ExecutionPanel, modal xóa record.
  - `ProjectQuickActions.tsx`: Build/Run/Stop một chạm trên listing.
  - `ExecutionStatus.tsx`: hiển thị trạng thái execution.
  - `executions.tsx`: hook `useProjectExecution` và registry execution (đặt ở `App`, giữ trạng thái qua điều hướng); polling output qua `refetchInterval`.
  - `project-view.ts`: logic lọc/sắp xếp/nhóm thuần (`defaultView`, `ProjectView`).
  - `projects.css`: style riêng.

## 4. Quyết định then chốt

- Lọc / sắp xếp / nhóm thực hiện **phía client**, tải danh sách với `limit` 200 (`LIST_LIMIT`).
- Import: **mặc định không tick sẵn** các suggestion; người dùng chủ động chọn.
- **Một execution active cho mỗi project.**
- Execution chỉ nằm **trong bộ nhớ** (không lưu DB); mất khi restart server.
- **Xóa record không xóa file** trên đĩa; khi đang chạy, modal cảnh báo và khóa nút xóa (B1).
- Không đổi shell và design tokens.
- Lỗi thao tác nhanh trên listing hiện `role="alert"` (B2).

## 5. Cách chạy test

```bash
npm run typecheck
npx eslint .
npx vitest run
PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts
```

- Config e2e tự dựng API cổng **7806** + Vite cổng **5186** với data dir tạm, cô lập khỏi dữ liệu dev.
- `UX_EVIDENCE_DIR=<dir>` để lưu ảnh bằng chứng UX.
- Console có một lỗi 401 đầu tiên là bootstrap session, **dự kiến**, không phải lỗi.

## 6. Việc còn lại / backlog

- **UX-7** (xem `docs/ux-reviews/projects.md`): N2 phân cấp tiêu đề; N4b tên project dùng `<a href>`; N5 autofocus path, Enter ở ManualCreate, mục Command Palette (Import/tìm kiếm), nút Chọn tất cả; N6 Hoàn tác cho archive; N8 nhãn Select lọc, toolbar 390px; N9 skeleton loading; N10 căn chỉnh nhỏ, bỏ `.dwp-project-detail-grid`.
- **T023+:** User Story 2 (theo `specs/001-developer-workspace-portal/tasks.md`).
- **Nợ kỹ thuật:** bundle chunk ban đầu > 500 kB (cảnh báo Vite, ghi nhận không chặn); polling tải toàn bộ output mỗi giây cho mỗi dòng đang chạy (nên chuyển sang tải gia tăng/SSE).

## 7. Lưu ý môi trường

- Hook caveman làm gọn output công cụ (thân hàm có thể bị lược); nếu bị cắt, dùng `caveman_retrieve` với handle `ccr_...` hoặc đọc lại bằng `sed -n`/Read.
- Không có quyền `pkill` và `curl` trong môi trường này.
- Quy trình (từ `~/.claude/CLAUDE.md`): đọc file liên quan, trình bày kế hoạch, chờ duyệt trước khi sửa; sau khi sửa chạy test + lint đến khi xanh; cập nhật tài liệu tiếng Việt compact.
