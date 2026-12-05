# Bàn giao FB-D5: chi tiết node, hành động, retry (Workspace DAG)

Nhánh `feat/portal-feedback-r3`. Không thêm dependency. Chưa push (người dùng tự push khi Ubuntu và Windows đều ổn).

## Đã có
- Panel chi tiết node 3 tab (Tổng quan, Lần thử, Log) trong `apps/web/src/screens/workspaces/graph/detail/`. Realtime theo `RunNodeStore`; log dùng `OutputViewer` + `useExecutionOutput` (lazy, bundle vẫn trong ngân sách).
- Ma trận hành động theo trạng thái: `node-actions.ts` (hàm thuần, phản chiếu `ALLOWED` của scheduler). Hành động không áp dụng thì ẩn; áp dụng nhưng chưa dùng được thì tắt kèm lý do (`busy`, `oldRun`, `cancelled`, `noAction`, `runActive`).
- Menu hành động `ActionMenu` (role=menu): chuột phải, nút ⋯ trên thẻ, `Shift+F10`/`ContextMenu`/`.` trên canvas, nút "Thao tác khác" của panel, cột Thao tác ở bảng tab Danh sách (`RowActions`). `R` = thử lại node lỗi.
- Hộp xác nhận `ConfirmActionDialog` cho Skip, Mark success, Dừng member, Thử lại cả nhánh, Hủy run, Chạy lại cả đồ thị: nêu hậu quả, liệt kê node bị ảnh hưởng, lý do tùy chọn (audit). Focus bị giữ trong hộp và trả về nút đã mở.
- `RunControls` trên thanh Run: "Thử lại các node lỗi (n)" và "Chạy lại cả đồ thị" khi run `failed`/`partial` (tạo run mới, giữ node đã xong); "Hủy run" khi đang chạy.
- Retry UX: chính sách (tối đa N lần, backoff, trần, jitter, retryOn), tiến độ lần thử, đếm ngược lần kế, lịch các lần chờ, lịch sử attempts kèm exit code/thời lượng/lỗi từng lần.
- Lỗi 409 qua `describeNodeActionError` (nêu trạng thái node + hành động còn được phép), toast + `aria-live`.
- API client (đã commit `0d76013`): `getWorkspaceNode`, `performWorkspaceNodeAction`, `cancelWorkspaceRun`, `retryWorkspaceRun`, `runWorkspaceMember`, `stopWorkspaceMember`.
- i18n: `wsdag-detail.ts` (vi/en), khóa `wsdag.detail.*`, `wsdag.action.*`, `wsdag.runcmd.*`, `wsdag.table.*`; ratchet `check:i18n` = 0.

## Cách hoạt động cần biết
- Server không trả danh sách hành động hợp lệ, nên client tự tính; nếu trạng thái đổi giữa chừng server trả 409 `WORKSPACE_NODE_ACTION_INVALID {state, allowed}` và UI làm mới cache + giải thích.
- `CanvasActionsContext` ổn định (200 thẻ không render lại); `NodeActionsContext` phản ứng theo run/status. Provider `NodeActionsProvider` bọc `WorkspaceRunPanel` + tab trong `WorkspaceDetailScreen`.
- Antd `Modal` chỉ trả focus khi `open` chuyển false; hộp xác nhận bị gỡ khi đóng nên tự trả focus (`ConfirmActionDialog`).
- Nút "Thao tác khác" trong panel không đặt `aria-label` riêng (axe `label-content-name-mismatch` với chữ hiển thị).

## Test
- vitest: `apps/web/test/workspaces/graph/detail/` (48) + toàn bộ `test/workspaces`, `test/i18n` (244 xanh).
- e2e mock: `e2e/workspace-dag-detail.spec.ts` (13, dùng `e2e/workspace-dag-detail-support.ts`: `DagActionApi` mô phỏng route node-action/cancel/retry của FB-D2).
- e2e server thật: `e2e/workspace-dag-detail-real.spec.ts` (3: thử lại từ node lỗi, Mark success, Skip, script lỗi lần đầu rồi thành công bằng marker file).
- Lệnh: `PLAYWRIGHT_CHANNEL=chrome DWP_WEB_PORT=5386 DWP_PORT=8006 npx playwright test --config apps/web/playwright.config.ts workspace-dag-detail --workers 1`. Máy đang tải nặng thì mỗi test 20–50 s (spec đặt timeout 90 s).

## Còn lại / cần người kiểm tay
- Tab "Cấu hình" của panel thuộc inspector chế độ Sửa (D4); "Chạy action khác" ad-hoc từ UI chưa làm (panel mới liệt kê ad-hoc đã chạy); "Retry nhánh" cho nhiều node một lúc chưa có.
- Kiểm tay: trình đọc màn hình thật (menu, hộp thoại, toast), cảm ứng thật với nút ⋯, "Mở terminal" trên phiên thật.
- `WorkspaceCanvas.tsx`, `NodeCard.tsx`, `WorkspaceDetailScreen.tsx` và hai `i18n/locales/*/index.ts` chung với D4: các hunk của FB-D5 đã commit riêng, phần còn lại của D4 nằm trong working tree.
