# 12 – Bảng thuật ngữ và quy ước i18n (vi/en)

Trạng thái: ÁP DỤNG từ LR-I0 (người dùng đã duyệt: mặc định tiếng Việt cố định + "Theo hệ thống", thuật ngữ Git/CLI giữ tiếng Anh ở bản Việt). Bổ sung cho `11-i18n-audit.md` (kiểm kê) và mục F của `10-layout-redesign.md`.

## 1. Kiến trúc đã chọn

- **Tự viết, 0 dependency** (`apps/web/src/i18n/`). Lý do: chỉ 2 ngôn ngữ; từ điển TypeScript cho kiểu khóa + kiểm tra thiếu khóa lúc `tsc` (thư viện i18next/FormatJS cần khai báo kiểu thêm và vẫn kiểm tra tham số yếu); ~1,5 KB mã, không thêm bundle; plural/số/ngày dùng thẳng `Intl.*`. API giữ dạng `t('key', { n })` nên có thể thay adapter sang react-i18next sau này nếu cần > 2 ngôn ngữ hoặc dịch qua TMS.
- `locales/vi/*.ts` là **gốc kiểu** (`as const`); `locales/en/*.ts` khai báo `Dictionary<typeof vi…>` nên thiếu/thừa khóa là lỗi typecheck. Mỗi khu vực một cặp file (`common`, `shell`, `ds`, `panels`, `settings`…) để hai người làm song song không đụng nhau; thêm khu vực mới ở `vi/index.ts` + `en/index.ts`.
- `translate(key, params)` dùng ngoài React (model thuần, callback), `useT()` → `{ t, locale }`, `useFormat()` → định dạng `Intl` theo ngôn ngữ, `useLanguage()` → `{ preference, setPreference }`, `labelTable({...})` giữ kiểu `labels[state]` của các bảng nhãn cũ nhưng dịch khi đọc.
- Lựa chọn lưu ở `localStorage['dwp.ui.language'] ∈ {vi,en,system}`, đọc trước first paint (`initI18n()` trong `main.tsx`), đồng bộ giữa tab qua `storage` event, `<html lang>` theo ngôn ngữ đang dùng, antd `ConfigProvider locale` (vi_VN/en_US: "(optional)", "Close", "No data", phân trang, thông báo validate). Mặc định `vi`, không đọc `navigator.language` trừ khi người dùng chọn "Theo hệ thống".
- Hồ sơ ứng dụng: khóa `language` (`vi|en|system`) được áp khi kích hoạt hồ sơ (cùng chỗ theme/density).

## 2. Quy tắc

1. Mọi chữ người dùng nhìn thấy đi qua từ điển. Chuỗi mới ở thư mục đã migrate bị ESLint cảnh báo (`no-restricted-syntax`) và `scripts/check-i18n.mjs` (ratchet, `scripts/i18n-baseline.json`) chặn không cho số dòng chứa tiếng Việt hard-code tăng. Một WP chạm màn nào thì chuyển hết chuỗi màn đó trong cùng WP.
2. Tên khóa: `khu-vực.mục.ý` (camelCase), ví dụ `nav.projects`, `page.executions.detail.title`, `panel.exec.cancelAria`. Khóa plural có đủ `_one` và `_other` ở CẢ HAI ngôn ngữ (vi cùng nội dung), gọi `t('palette.count', { n })`.
3. Tham số dạng `{name}`; khóa có tham số bắt buộc truyền đủ (kiểm tra lúc biên dịch). Khóa không tham số mới được bỏ vào bảng dữ liệu (`PlainKey`).
4. Bản `en` không chứa chữ Việt có dấu (test từ điển). Tên ngôn ngữ viết bằng chính ngôn ngữ đó ("Tiếng Việt", "English") nằm ở `i18n/languages.ts`, không trong từ điển.
5. Định dạng ngày/số/dung lượng/thời lượng/so sánh chữ chỉ dùng `i18n/format.ts` (`vi` → `vi-VN`, `en` → `en-US`); không gọi `toLocaleString('vi-VN')` trực tiếp.
6. Dữ liệu người dùng, output lệnh, stderr Git, tên file/nhánh KHÔNG dịch.
7. Chuỗi do máy chủ trả (`error.message` tiếng Anh) chưa dịch ở LR-I0: lớp lỗi theo mã làm ở LR-I1.

## 3. Thuật ngữ giữ nguyên ở bản Việt

Danh từ riêng của sản phẩm, viết HOA đầu và viết GIỐNG NHAU ở menu, tiêu đề trang, palette, nút "Mở …":

| Thuật ngữ | Ghi chú |
| --- | --- |
| Project, Workspace, Repository, Execution, Terminal, Process, Port, Environment, Workflow, File | số nhiều làm nhãn mục (Projects, Executions…); trang chi tiết viết "Chi tiết Project/Execution/Repository/Workspace/Workflow Run" |
| Action, Run, Node, Member, Output, Task, Backend, Realtime, Design System | giữ nguyên trong cả câu |
| Git/CLI: commit, push, pull, fetch, merge, rebase, stash, tag, remote, diff, reflog, cherry-pick, revert, reset, HEAD, SHA, shell, stdout/stderr, exit code | không dịch |

Các thuật ngữ khác dịch sang tiếng Việt thông thường (Tổng quan, Thông báo, Cài đặt, Giao diện, Mật độ, Hồ sơ…). Ở bản `en` mọi thứ dịch đủ.

## 4. Nhãn điều hướng và tiêu đề trang

| Khóa | vi | en |
| --- | --- | --- |
| `nav.overview` | Tổng quan | Overview |
| `nav.projects` | Projects | Projects |
| `nav.workspaces` | Workspaces | Workspaces |
| `nav.executions` | Executions | Executions |
| `nav.terminals` | Terminals | Terminals |
| `nav.processes` | Processes | Processes |
| `nav.ports` | Ports | Ports |
| `nav.repositories` | Repositories | Repositories |
| `nav.environments` | Environments | Environments |
| `nav.workflows` | Workflows | Workflows |
| `nav.files` | Files | Files |
| `nav.notifications` | Thông báo | Notifications |
| `nav.settings` | **Cài đặt** (trước: "Settings" ở menu, "Cài đặt" ở tiêu đề) | Settings |

Menu, palette ("Mở {name}") và `<h1>` của trang chỉ mục dùng CHUNG khóa `nav.*` nên không thể lệch. Tiêu đề trang con: `page.*.title` (vi: Chi tiết Project/Execution/Repository/Workspace, Chi tiết Workflow Run, Tạo Workflow, Sửa Workflow, Import Project; en: … details, Create/Edit Workflow).

## 5. Nhãn trạng thái (dịch ở bản Việt)

| Nhóm | Trạng thái | vi | en |
| --- | --- | --- | --- |
| Execution | Pending / Queued / Starting / Running | Chờ / Trong hàng đợi / Đang khởi động / Đang chạy | Pending / Queued / Starting / Running |
|  | Succeeded / Failed / Cancelled / TimedOut / Unknown | Thành công / Thất bại / Đã hủy / Quá thời gian / Không rõ | Succeeded / Failed / Cancelled / Timed out / Unknown |
| Process (tag dùng chung) | Starting / Running / Stopping / Stopped / Exited / Crashed / Orphan / Unknown | Đang khởi động / Đang chạy / Đang dừng / Đã dừng / Đã thoát / Đã lỗi / Mất theo dõi / Không rõ | Starting / Running / Stopping / Stopped / Exited / Crashed / Orphan / Unknown |
| Service | Stopped / Starting / Ready / Degraded / Failed / Blocked / Unknown | Đã dừng / Đang khởi động / Sẵn sàng / Không ổn định / Thất bại / Bị chặn / Không rõ | Stopped / Starting / Ready / Degraded / Failed / Blocked / Unknown |
| Quyền sở hữu process (màn Processes) | managed / orphan / lost / unmanaged | **Do portal quản lý / Mất theo dõi / Đã mất / Ngoài portal** (trước: Managed / Orphan / Lost / Unmanaged) | Managed / Orphan / Lost / Unmanaged |
| Chủ cổng (màn Ports) | managed / unmanaged / unknown | **Do portal quản lý / Ngoài portal** / Không rõ quyền | Managed / Unmanaged / Unknown access |
| Kết nối | connected / reconnecting / resyncing / offline | Đã kết nối / Đang kết nối lại / Đang đồng bộ / Chưa kết nối | Connected / Reconnecting / Syncing / Not connected |

Khóa: `status.<nhóm>.<Trạng thái>` (execution/process/service), `connection.*`, `process.status.*`, `port.owner.*`. `StatusTag` đọc nhãn qua khóa, vì vậy `statusTokens.*.*.labelKey` thay cho `label`.

## 6. Chuỗi của antd

Nhờ `ConfigProvider locale`: nút đóng Modal/Drawer ("Close" → "Đóng"), `<Empty>` ("No data" → "Trống"), `requiredMark="optional"` ("(optional)" → "(Tùy chọn)"), OK/Cancel của Popconfirm khi thiếu `okText`, tooltip sort/filter của Table, thông báo validate của Form. Chuỗi riêng của phân trang danh sách nằm ở `list.pager.*` (giữ nguyên chữ cũ).

## 7. Cách thêm một chuỗi

1. Thêm khóa vào `locales/vi/<khu-vực>.ts` (giá trị tiếng Việt, `as const`) và `locales/en/<khu-vực>.ts` (đủ khóa, không dấu tiếng Việt).
2. Dùng `const { t } = useT()` trong component hoặc `translate('key', {…})` ngoài React; bảng nhãn enum dùng `labelTable`.
3. `npx tsc --noEmit -p apps/web/tsconfig.json`, `npx vitest run apps/web/test/i18n`, `npm run check:i18n` (sau khi giảm số dòng: `npm run check:i18n -- --update`).
