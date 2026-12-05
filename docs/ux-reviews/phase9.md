# UX gate — Phase 9: phản hồi dùng thử vòng 1 (T072–T080) (2026-11-28)

Nguồn: góp ý của người dùng sau khi chạy thử bản demo (`specs/.../tasks.md`, Phase 9). Hai nhóm được duyệt riêng bởi `ui-ux-owner`: **A** (giao diện: bảng dưới, ListView, Projects) và **B** (Repositories độc lập + Git nâng cao). Không có bảng điểm 8 tiêu chí chi tiết cho từng nhóm trong báo cáo gate được chuyển lại; chỉ ghi điểm tiêu chí gây chặn.

Bằng chứng: ảnh `docs/ux-reviews/assets/{bottom-panel,list-views,repos,git-advanced}/` (bottom-panel 16, list-views 36, repos 96, git-advanced 56); e2e mocked `bottom-panel.spec.ts` (22), `list-views.spec.ts` (16+ test và ma trận 96 tổ hợp Projects: chế độ × cỡ × theme × viewport), `repos.spec.ts` (25), `git-advanced.spec.ts` (30 + ma trận) — không tràn ngang, axe WCAG A/AA không lỗi critical/serious; e2e **server thật** `repos-git-real.spec.ts` (14) + `projects-clone-real.spec.ts` (4) = 18 test git thật với **remote bare cục bộ**.

## Nhóm A — bảng công cụ dưới (T072), khung ListView (T074), Projects edit/duplicate/clone (T073)
**Gate: PASS có điều kiện → đã sửa các mục chặn/điều kiện.**
- **B1 (hiểu nhầm):** nút "Hủy" của hộp thoại Clone chỉ đóng modal nhưng clone **vẫn chạy nền**. Sửa: nhãn "Đóng (clone vẫn chạy nền)" + chú thích; nút đóng và Esc cùng một hành vi; đóng thì invalidate danh sách để project mới (nếu có) hiện ra.
- **C1 (thiếu spec DS):** thêm spec vào `component-specs.ts` và demo trên `/_ds` cho `ListView`/`ListToolbar`/`ListPagination` và `BottomPanel`/`PanelResizeHandle`.
- **N1** nút mở bảng dưới ở ≤768px (trước chỉ có phím tắt/chuột); **N2** chú thích cột Chi tiết chỉ hiện từ 769px; **N3** "nhóm theo ngôn ngữ" chỉ nhóm trong trang hiện tại (nói rõ); **N4** status bar dùng `/health` + realtime thật thay vì MOCK; **N9** `clearFilters` đặt lại cả `archived`; nhãn cỡ **Nhỏ/Vừa/Lớn/Rất lớn** thay cho small/normal/large/huge.

**Backlog UX-7 (nhóm A):** N5 cỡ small chưa thật dày, thẻ small xuống dòng ở nút ghim; N6 toolbar Projects quá cao ở 390px (gom bộ lọc vào popover); N7 vùng bấm resize handle 7px; N8 panel đang mở lưu `open` bật Drawer mobile ngay lúc tải; N10 vặt: "Modules (0)" khi đang tải, Enter không submit drawer, hoàn tác lưu trữ, cổng module dùng Input vs InputNumber.

## Nhóm B — Repositories độc lập + Git nâng cao (T075–T079)
**Gate lần 1: FAIL (tiêu chí 5 = 3/5)** → đã sửa → **PASS có điều kiện**.
- **B1 (BLOCKING, mất dữ liệu):** "Lấy ours/theirs" ở màn xung đột **xóa bản nháp sửa tay** mà không hỏi. Sửa: `ConsequenceDialog` nêu hệ quả, **mặc định focus "Giữ nguyên"**; bản nháp chỉ bị bỏ khi xác nhận (test mocked có xác nhận/hủy).
- **Dịch hệ quả hủy diệt sang tiếng Việt ở UI** (xử lý mục tồn đọng N1 của gate Git cũ, `environments-git.md`): lớp `apps/web/src/screens/repositories/git-consequences.ts` ánh xạ **mẫu câu thật của server** (`packages/modules/src/git/planners.ts`) sang tiếng Việt, câu không nhận ra giữ nguyên bản gốc; có test riêng `apps/web/test/repositories-advanced/git-consequences.test.ts`. Nhãn bên **ours/theirs** do server trả tiếng Anh cũng được dịch ở UI.
- **N2** bỏ checkbox ngõ cụt về marker xung đột; **N3** focus + `role=status` khi đổi thứ tự dòng rebase -i; **N4** sửa câu hoàn tác mâu thuẫn; **N5** Popconfirm cho "Hủy clone", bỏ message tiến độ trùng; **N6** gợi ý phím của đồ thị đủ; **N8** nhãn tiếng Việt.

**Backlog UX-7 (nhóm B):** N7 hint hậu quả cho `prune` và "kèm tag" khi push; N9 mất nháp khi đổi tab, Popconfirm xóa nhánh (mục tồn đọng từ gate Git cũ), liệt kê tối đa 20 commit (thêm "và N commit nữa"); hex làn đồ thị hard-code ngoài token; đồ thị/reflog chưa ảo hóa danh sách; rebase -i chưa kéo-thả (chỉ đổi thứ tự bằng nút); chưa có UI blame (API có).

## An toàn Git (đánh giá đặc biệt)
Thao tác hủy diệt/viết lại lịch sử đi qua `describe → xác nhận → token một lần` (docs/21); thao tác dở dang (merge/rebase/cherry-pick/revert) không bao giờ để repo kẹt mà UI không biết (`repoState`, nút Tiếp tục/Bỏ qua/Hủy); fetch/pull/push **bắt buộc chọn remote và branch** (không `--all`, không `pull` trần) — API trả 422 `REMOTE_REQUIRED`/`BRANCH_REQUIRED` khi thiếu (docs/20) và e2e thật kiểm các nút fetch/pull/push bị khóa cho đến khi chọn đủ.

## Bằng chứng e2e server thật (18 test) và lỗi tìm thấy
`repos-git-real.spec.ts` (14) + `projects-clone-real.spec.ts` (4) dùng git thật với remote bare cục bộ: init/đăng ký, clone (tiến độ, hủy), sync chọn remote+branch bắt buộc, tag/branch/remote, đồ thị, merge xung đột + giải quyết, cherry-pick, revert, stash, reflog, rebase -i, token stale; ListView trên server thật + sửa metadata/module/nhân bản record. **Một lỗi sản phẩm UI do e2e thật phát hiện và đã sửa:** trạng thái Projects trống thiếu nút **Clone**. Nhãn ours/theirs tiếng Anh từ server đã dịch ở UI.

## Giới hạn đã biết
- Token Git khi **đổi đích** (remote/repo khác sau khi describe) báo "invalid" thay vì "stale" — an toàn (vẫn bị từ chối) nhưng lời nhắn kém chính xác.
- **AUTH_FAILED thật chưa kiểm** (máy không có sshd/credential server); chỉ kiểm nhánh lỗi không kết nối/URL không hợp lệ.
- Tiến độ clone chỉ **poll REST** (~1 s), job clone nằm trong bộ nhớ (mất khi backend restart; repo đã clone xong vẫn ở registry); URL `http://`/`git://` bị từ chối (chỉ `https://`, `ssh://`, scp-like, `file://`, đường dẫn cục bộ); danh sách đường dẫn cấm là cứng.
- Chưa kiểm screen reader thật; chưa kiểm Windows.
