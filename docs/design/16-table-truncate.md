# 16 — Bảng đẹp hơn và cắt gọn nội dung dài (FB-A, feedback vòng 3 mục 3+4)

> Trạng thái: **ĐÃ LÀM** (2026-12-05). Nhánh `feat/portal-feedback-r3`. Không thêm thư viện.

## Vấn đề

1. Bảng chung (ListView v2, antd Table): ô sát lề, góc vuông, không phân biệt header, trông "thô".
2. Cột "Chủ cổng" (Ports) và mọi ô/thẻ nhỏ có thể chứa chuỗi rất dài (command line VS Code hàng nghìn ký tự) làm bảng phình, hàng cao vọt, mất cân đối.

## Giải pháp

### Khung bảng — `design-system/ListView/table.css` (nạp từ `ListView.tsx`)

- Áp cho **mọi** `.ant-table-wrapper` (cả `AuditPanel`, `EnvPreview`); mật độ lấy từ biến `--dwp-lv-*` của ListView (4 cỡ), ngoài ListView dùng giá trị mặc định.
- Khung: viền `--dwp-border`, bo `--dwp-radius-lg`, bóng nhẹ, `overflow: clip` (bo góc mà không tạo scroll container nên header sticky vẫn dính vào vùng cuộn của `ListRegion`).
- Ô: `padding-block = --dwp-lv-pad`, `padding-inline = --dwp-lv-pad-x` (space-3, large/huge space-4), `min-width: 0`, `overflow: hidden`.
- Header: nền `color-mix(text 5%, surface)`, chữ phụ, đậm, không vạch dọc; hàng zebra 2,5%; hover/selected pha từ `--dwp-primary`. Chỉ dùng token (ratchet `layout-tokens.test.ts` không đổi).
- `list-view.css`: ô bảng của ListView luôn **một dòng** (`nowrap` + ellipsis) làm lưới an toàn cho chữ thường; virtualized >60 hàng không đổi.

### Cắt gọn — `design-system/TruncatedText.tsx`

- `<TruncatedText text lines? mono? secondary? tip? copyable? focusable? />`: 1 dòng + ellipsis (hoặc `lines` dòng, line-clamp). `min-width: 0`, không phình theo nội dung.
- Chỉ ô **thực sự bị cắt** (đo `scrollWidth/scrollHeight`, 1 `ResizeObserver` dùng chung) mới `tabIndex=0` + popup: ô ngắn không tốn gì.
- Popup (antd Tooltip, rộng tối đa 16×space-8, cao tối đa 8×space-8, cuộn): hover (trễ 0,2 s) và **focus bàn phím**; `Esc` đóng (preventDefault, không thoát Focus mode); nút Sao chép + `Ctrl/Cmd+C` khi đang focus (không có vùng chọn). `aria-describedby` do rc-tooltip tự gắn.
- Chuỗi hàng nghìn ký tự: DOM inline cắt ở `MAX_INLINE_CHARS` (1024), popup tới `MAX_TIP_CHARS` (20.000) kèm ghi chú "Hiển thị x trong y ký tự"; Sao chép luôn lấy đủ.
- Trong nút/link (`focusable={false}`): popup mở khi hover và khi nút nhận focus-visible; tên truy cập của nút vẫn là `aria-label` đầy đủ (tránh phần tử focus lồng nhau).
- `tip`: popup/sao chép dùng chuỗi khác chuỗi hiển thị (tên chương trình ↔ cả command), luôn có popup.
- i18n: `trunc.*` ở `i18n/locales/{vi,en}/trunc.ts`.

### Nơi đã áp dụng

Ports (chủ cổng, địa chỉ, command, gán cho, user, binding), Processes (tên, command, lý do mất, project), Executions (action, project, command), Projects (tên, đường dẫn, mô tả, tag, action), Repositories (tên, path, tag, modal thêm/clone), Workflows/Workspaces (tên, mô tả, lỗi run, env), Notifications (tiêu đề, nội dung, ghi chú gửi), Files (tên mục, kết quả tìm), Environments (preview giá trị/khóa), Overview (chi tiết cảnh báo), ActionsPanel (command), StopProcessDialog, ProjectModulesPanel/ProjectImportScreen (path). `<pre>` command ở drawer process/execution có `max-height` + cuộn + focus được.

## Kiểm thử

- Unit: `test/design-system/truncated-text.test.tsx` (clipText, đo tràn, focus/Esc/Ctrl+C, giới hạn DOM, nhiều dòng, children, rỗng).
- E2E mock: `e2e/truncate-table.spec.ts` — Ports command ~3.000 ký tự: bảng không tràn ngang, độ cao hàng ổn định, hover/focus hiện đủ, Esc, Ctrl+C, 4 cỡ, list/grid, Processes ảo hóa 100 hàng; axe 0 critical/serious dark+light.

## Việc còn lại / giới hạn

- Nút/link chỉ hiện popup khi hover hoặc focus-visible của chính nút (không tab vào popup).
- Các `Typography.Text`/`<code>` rải rác trong modal/form chưa chuyển hết; chúng vẫn bọc dòng (`overflow-wrap`), không phình layout.

## FB-E: header của thẻ lưới (2026-12-05)

Triệu chứng: ở chế độ lưới màn Ports, thẻ có "Cổng 23677" cùng hàng với tên chủ cổng rất dài (command line của VS Code) bị chồng chữ.

- **Gốc lỗi.** `.dwp-fl-primary` là flex; trường đầu có `flex: 1 1 auto`, mọi `.dwp-field` có `min-width: 0`. `TruncatedText` (FB-A) là `white-space: nowrap`, nên flex-basis của trường chủ cổng = độ dài cả chuỗi. Phần thiếu được chia theo `flex-shrink × flex-basis` → trường "Cổng N" (basis nhỏ) vẫn bị ép về vài chục px, chữ ngắt hai dòng và tràn sang đè lên chủ cổng. Cùng cơ chế làm badge trạng thái bị ép ở Executions/Processes khi tên rất dài.
- **Sửa (một chỗ, lớp dùng chung `list-view.css`).** `.dwp-fl-primary > .dwp-field { flex: none; max-width: 100%; white-space: nowrap }` — trường ngắn giữ kích thước, không ngắt dòng. `.dwp-fl-primary > .dwp-field:has(.dwp-trunc) { flex: 1 1 0; min-width: 0 }` — chỉ trường chứa `TruncatedText` co lại (ellipsis một dòng, hover/focus vẫn hiện toàn văn). `justify-content: space-between` giữ vị trí cũ của badge. Thẻ cùng hàng cao đều nhờ `align-items: stretch` của grid + `margin-top: auto` ở phần cuối thẻ.
- **Phạm vi.** Mọi màn dùng `ListView` (Ports, Processes, Executions, Projects, Workspaces, Workflows, Repositories, Notifications) đi qua cùng `FieldLayout`, nên không cần sửa từng màn. Files và Environments không có thẻ lưới (bảng/panel, đã bọc bằng `TruncatedText` ở FB-A). Bảng binding của Ports chỉ có chế độ bảng.
- **Kiểm.** `test/design-system/card-header-css.test.ts` (hợp đồng CSS; jsdom không có layout) và `e2e/card-geometry.spec.ts` đo bounding box thật bằng `card-geometry-support.ts` (hộp nhìn thấy của từng đoạn chữ, đã cắt theo mọi tổ tiên `overflow`; không hai đoạn giao nhau > 1px, không đoạn nào ra ngoài thẻ, thẻ cùng hàng chênh cao ≤ 1px).
