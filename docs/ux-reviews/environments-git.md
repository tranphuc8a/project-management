# UX gate — US5 Environments & Git (2026-11-28)

Phạm vi: `/environments` (profile + kế thừa, biến secret che/reveal có audit, giải biến có nguồn từng khóa, nhật ký secret, export/import), `/repositories` (status/diff/stage/commit/lịch sử/nhánh, thao tác hủy diệt describe → xác nhận → token), chọn env profile trong form action.

Bằng chứng: ảnh `docs/ux-reviews/assets/environments-git/` (64 ảnh); e2e mocked `apps/web/e2e/environments-git.spec.ts` (27 test: overflow + axe WCAG A/AA dark/light × 4 viewport không lỗi critical/serious; SC-006 stage→commit 4 thao tác; hủy diệt không có nút 1-click; token stale/expired buộc xác nhận lại; secret không rò DOM khi chưa reveal, tự che sau 10s).

## Gate lần 1: FAIL (tiêu chí 5 = 3/5) → đã sửa → PASS
- **B1 (BLOCKING, rò secret):** tắt cờ Secret trên biến secret đã lưu (không gõ lại giá trị) làm server lưu plaintext, hiển thị ở danh sách/giải biến/lịch sử/export mà không xác nhận, không audit. **Sửa hai lớp:** (server) `EnvironmentsRepository.writeVariable` ném `InvalidEnvironmentInputError` khi chuyển secret → thường mà không kèm `value` mới (test storage); (UI) công tắc Secret không tắt được cho đến khi nhập giá trị mới, kèm cảnh báo hệ quả và xác nhận khi Lưu; `toReplaceRequest` không bao giờ tạo `secret:false` thiếu `value`. Test: vitest env-model + e2e mocked (bị chặn, không có PUT plaintext).
- Cũng đã sửa: N3 (Lưu có xóa biến/ghi đè secret cần xác nhận nêu số lượng), N5 (vùng `role="status"` khi hiện/che secret, không chứa giá trị), N6 (focus mặc định "Hủy" ở xóa profile; `closable={!executing}` ở hộp thoại hủy diệt).

## Điểm rubric: 4/4/4/4/4(sau sửa)/4/4/4 — **PASS**

## An toàn Git (đánh giá đặc biệt)
Mọi thao tác hủy diệt đi qua describe → xác nhận → token một lần gắn trạng thái repo; liệt kê chính xác file/commit bị ảnh hưởng; nút xác nhận mang tên hành động; "Hủy, giữ nguyên" focus mặc định; token stale/expired/used buộc đọc mô tả mới và xác nhận lại.

## Backlog UX-7
N1 hậu quả hủy diệt do server trả bằng tiếng Anh (`packages/modules/src/git/planners.ts`) — cần dịch ở UI hoặc trả mã+tham số; N2 mất bản nháp biến khi đổi profile/tab; N4 xóa nhánh không-force chưa có Popconfirm; N7 liệt kê tối đa 20 commit (thêm "và N commit nữa"), kiểm màu Alert warning ở theme light.
