# Projects (T019–T021) — UX review

**Trạng thái:** **PASS có điều kiện → đã xử lý BLOCKING** (`ui-ux-owner`, 2026-11-27). Lần đầu: điểm 3/5 ở "Feedback & states" và "Prevention & recovery" do B1/B2; cả hai đã sửa và có test hồi quy. Các mục N2, N5, N6, N8–N10 chuyển sang backlog UX-7.

## Bằng chứng (Ubuntu, Node 22.22.1, Chrome hệ thống)

- `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`: toàn bộ `apps/web/e2e/projects.spec.ts` (mock: empty/error/filter/sort/group/flag, quick Run/Stop, thực thi hoàn tất nhanh, Stop lỗi, import ready/zero-selection/duplicate/conflict/unknown/path bị từ chối, xóa record) + hành trình server thật.
- Ma trận 3 màn × dark/light × 1280/1024/768/390: không tràn ngang, axe WCAG 2.0/2.1/2.2 A/AA không có lỗi critical/serious, không lỗi runtime. Ảnh: `docs/ux-reviews/assets/projects/{listing,import,detail}-{dark,light}-{1280,1024,768,390}.png` (sinh lại bằng `UX_EVIDENCE_DIR=<dir>`).
- **SC-001:** từ trang Import tới run thành công = 5 thao tác (nhập path, Phát hiện, chọn Run, Import, Run), <60 s (số đo thực được gắn annotation trong báo cáo Playwright).
- **SC-002:** Build/Run/Stop là 1 thao tác từ listing; từ trang chi tiết Run = 1, Stop = 1.
- Xóa record không chạm file: test so sánh `package.json` trước/sau.

## Điểm sau khi sửa B1/B2 (tối thiểu 4/5 mỗi tiêu chí)

| #   | Tiêu chí                | Điểm                                                                                            |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | Visual hierarchy        | 4                                                                                               |
| 2   | Nhất quán design system | 4                                                                                               |
| 3   | Hiệu quả tác vụ         | 4                                                                                               |
| 4   | Feedback & trạng thái   | 4 (B2: lỗi Stop hiện cả trên listing)                                                           |
| 5   | Phòng ngừa & phục hồi   | 4 (B1: xóa bị chặn khi đang có action chạy)                                                     |
| 6   | Bàn phím & a11y         | 4 (N3: nhãn nút cố định + `aria-pressed`; N4: `role="group"`; N7: `aria-live="off"` cho output) |
| 7   | Responsive/mật độ       | 4                                                                                               |
| 8   | Hiệu năng cảm nhận      | 4                                                                                               |

## Backlog (không chặn)

N2 cỡ chữ h2 tên project ở Detail; N4b tên project dùng `<a href>`; N5 autofocus ô path, Enter ở form tạo thủ công, mục Command Palette cho Import/tìm kiếm, "Chọn tất cả"; N6 hoàn tác Archive; N8 nhãn ngữ cảnh cho Select lọc / toolbar gọn ở 390px; N9 skeleton, polling chỉ lấy trạng thái thay vì cả output; N10 căn chỉnh nhỏ + CSS `.dwp-project-detail-grid` chưa dùng.

Kết quả chạy cuối (2026-11-27, Ubuntu/Chrome): typecheck/eslint/prettier sạch; vitest 47/47; Playwright 26/26 (gồm hành trình thật SC-001 và ma trận axe/overflow 3 màn × 2 theme × 4 viewport).
