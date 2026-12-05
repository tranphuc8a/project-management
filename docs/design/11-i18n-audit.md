# 11 – Kiểm kê i18n và đề xuất đổi ngôn ngữ (vi/en)

Trạng thái: bản kiểm kê + đề xuất, CHƯA có mã. Chỉ đọc mã, số liệu là ước lượng bằng grep/regex (sai số ±10%). Phạm vi: `apps/web/src` (229 file ts/tsx, 172 file có chữ Việt có dấu), `apps/server`, `packages/*`, `apps/web/e2e`, `apps/web/test`.

## 1. Kiểm kê chuỗi hard-code trong `apps/web/src`

Hiện KHÔNG có lớp i18n nào (không từ điển, không hook, không `ConfigProvider locale`). Mọi chuỗi nằm thẳng trong JSX/model.

### 1.1 Số liệu theo tầng

| Tầng | Vi | En (không tính nhiễu) | Ghi chú |
| --- | --- | --- | --- |
| Chuỗi literal có dấu tiếng Việt (`'…'`, `"…"`, template) | ~2.950 | – | 552 là template có/không `${}` (động, cần nội suy) |
| Đoạn text JSX có dấu | ~810 | ~60 thật (Project, Output, PID…) | text giữa thẻ |
| Thuộc tính `label/title/placeholder/aria-label/okText/cancelText/description…` | ~1.060 | ~85 | 580 chỗ `aria-label`/`role`; `okText` 36, `cancelText` 38 |
| `message.*` / `notification.*` / `Modal.*` | ~50 lời gọi | 1 | `message.success/error`… gọi trong callback, ngoài React tree |
| Cột bảng (`title:` trong `TableColumnsType`) | ~170 | ~28 | chỉ 4 `<Table>` thật, còn lại là ListView |
| Bảng nhãn enum (`Record<K, string>`) | 73 khai báo | – | 22 bảng `*Labels` lớn (status, severity, layer, kind…) |
| Hàm `describe*Error` / `translate*` | 12 + 5 | – | mỗi màn một bản dịch lỗi riêng |

Tổng ước lượng chuỗi UI duy nhất: **~3.500–3.800 chuỗi tiếng Việt**, **~130–200 mục tiếng Anh lọt vào UI** (≈4–5%). Trộn trong một câu (câu Việt chứa thuật ngữ Anh: "Xem diff", "File .env", "Profile con", "Id node") là rất phổ biến và cố ý (project, repository, execution, workspace, commit, branch…).

### 1.2 Theo thư mục màn hình (chuỗi Việt có dấu; En lọt UI ước lượng)

| Khu vực | Dòng mã | Chuỗi vi | En lọt UI (≈) |
| --- | --- | --- | --- |
| screens/repositories (+advanced) | 11.400 | ~910 | 25–30 (git verbs, Tag/Remote/Project) |
| design-system | 3.450 | ~220 | 10 (gallery nội bộ `_ds`, bỏ qua) |
| screens/projects | 3.030 | ~210 | 12 |
| screens/workspaces | 2.250 | ~195 | 8 |
| screens/settings | 1.970 | ~180 | 2 |
| screens/environments | 2.400 | ~175 | 6 |
| screens/workflows | 2.410 | ~165 | 15 |
| screens/files | 1.870 | ~160 | 3 |
| screens/terminals | 2.150 | ~155 | 8 |
| ports / executions / notifications / actions / processes / overview / panels / shell / App | 8.9k gộp | ~560 | ~40 |

Màn hình lớn nhất về công: repositories (≈25% toàn bộ chuỗi).

### 1.3 Các điểm tiếng Anh lọt vào UI (tiêu biểu, nhóm theo nguồn)

A. Nhãn điều hướng, tiêu đề trang, tab (domain term để nguyên, nhưng cạnh "Tổng quan"/"Thông báo" tiếng Việt → lệch):
- `shell/navigation.tsx:31-76` Projects, Workspaces, Executions, Terminals, Processes, Ports, Repositories, Environments, Workflows, Files; `:90` Settings; `:101` Design System (cạnh `:27` "Tổng quan", `:83` "Thông báo")
- `screens/{ports,processes,executions,files,terminals,environments,workspaces,repositories}/*-page.ts:6-7` và `workflows-page.ts:24`: `title: 'Ports'`… (mô tả vi, tiêu đề en)
- `shell/AppShell.tsx:233-234` "Settings"; `:417-418` "Backend", "Realtime"
- `panels/panel-model.ts:12-17` Terminals/Output/Executions/Tasks

B. Nhãn trạng thái/enum:
- `screens/processes/process-model.ts:21-24` Managed/Orphan/Lost/Unmanaged (mô tả `:28-31` là tiếng Việt)
- `screens/ports/port-model.ts:14-15` Managed/Unmanaged
- `screens/repositories/advanced/OperationsTab.tsx:43-50` Merge/Rebase/Rebase -i/Cherry-pick/Revert/Commit/Amend/Reset; `:614-622` Soft/Mixed/Hard (thuật ngữ git, có thể giữ)
- `screens/executions/OutputViewer.tsx:107-108` stdout/stderr (giữ được)

C. Nhãn form/cột/mô tả:
- `screens/executions/ExecutionDetailScreen.tsx:261,275,279,301` Project / Exit code / Timeout / ID; `ExecutionsScreen.tsx:112,138,169` cột Action/Project/Exit
- `screens/processes/ProcessesScreen.tsx:88-89,179` CPU/RSS/Process; `ProcessDetailDrawer.tsx:40-72` PID/PPID/Project/Execution
- `screens/projects/ProjectsScreen.tsx:299-315` Project/Stack/Tags; `ProjectDetailScreen.tsx:312-316` Framework/Tags
- `screens/repositories/RepositoriesScreen.tsx:255-272` Repository/Tag/Project
- `screens/workflows/WorkflowsScreen.tsx:408-428` Workflow/Node/Project; `WorkflowNodeEditor.tsx:184` "Timeout (ms)"; `actions/ActionFormModal.tsx:220,233` "Timeout (ms)", "Env profile"
- `screens/workspaces/WorkspaceRunPanel.tsx:30-51` Member/Execution; `overview/OverviewScreen.tsx:303-309,459-467` CPU/RAM/Project/Workspace

D. Chuỗi mặc định của antd (locale mặc định en_US vì chưa có `ConfigProvider locale`):
- `requiredMark="optional"` hiện "(optional)": `projects/CloneRepositoryModal.tsx:151`, `DuplicateProjectModal.tsx:123`, `ProjectModulesPanel.tsx:81`, `ProjectEditDrawer.tsx:143`, `terminals/ProfilesDrawer.tsx:128`
- Nút đóng "Close" (aria-label/title) của 46 `<Modal>` + 5 `<Drawer>`, "OK/Cancel" khi thiếu `okText` (16 `<Popconfirm>`, 36 `okText`/38 `cancelText` đã đặt tay)
- "No data" của `<Empty>` (86 chỗ; phần lớn đi qua `EmptyState` có tiêu đề riêng, riêng `design-system/CommandPalette.tsx:133` dùng trực tiếp), "Not Found" của 60 `<Select>` (không có `notFoundContent`), tooltip sort/filter của 4 `<Table>`, `Skeleton`, `Result`
- `design-system/ListView/ListPagination.tsx:5-17` đã dịch tay `Pagination` (trùng việc sẽ được `vi_VN` + override thay thế)
- Thông báo validate mặc định của `Form.Item rules` (5 chỗ, `validateMessages` chưa đặt)

E. Chuỗi do server trả, UI hiển thị nguyên văn tiếng Anh (chi tiết mục 2):
- `screens/projects/project-edit.ts:255,257` (nhúng/ trả `error.message`), `:232`
- `screens/repositories/git-model.ts:495,498`, `settings-model.ts:95,542`, `notifications-model.ts:258`, `terminals/terminal-model.ts:484` (fallback `description: error.message`)
- `notifications/NotificationsScreen.tsx:92`, `overview/OverviewScreen.tsx:147`: `notification.title` / `alert.title` = "X failed", "Port 3000 is in use"
- `workflows/workflow-model.ts:629,640-644`: dịch lỗi engine bằng regex trên câu tiếng Anh ("Script failed", "condition could not be evaluated: …") – mong manh

Ghi chú: không tìm thấy nhãn "Close"/"optional" ghi tay; hai chuỗi đó đến từ antd. "Managed/Unmanaged" nằm ở B.

## 2. Nguồn chuỗi từ server

- Mã lỗi HTTP mức thô: `ApiErrorCode` chỉ 8 giá trị (`packages/contracts/src/errors.ts`: VALIDATION_FAILED, NOT_FOUND, CONFLICT…). `message` luôn là tiếng Anh, 77 lời gọi `sendApiError(...)` ở `apps/server/src/http|routes`.
- Mã miền ổn định: có `details.errorCode` (≈43 chỗ gắn trong `apps/server/src/http/*-errors.ts`) với 11 enum, **~100 mã**: Git 30, Terminal 19+8 socket, Files 12, Workspace 9, Environment 8, Repo 5, Workflow 5, Port 4, Process 4, Notification 3, Monitoring 2. Cũng có `details.reason`, `details.files`, `details.stderr`, `details.requires`.
- Chưa có mã ổn định cho: execution (`execution-errors.ts`), project (`project-errors.ts`), backup có `errorCode` nhưng chưa nằm trong contracts enum, validation zod (`validation.ts`, message tự nối từ zod issue → en, đa dạng).
- Chuỗi tiếng Anh do server sinh ra: ~535 literal `message:/new XError('…')` trong packages (storage/repositories 132, modules/git 125, host/files 45, core/executions 25, …); phần lớn là thông điệp lỗi nội bộ; chỉ phần đi qua `sendApiError` mới đến UI.
- Dữ liệu sự kiện có chuỗi tiếng Anh LƯU TRONG DB: `notifications/service.ts:187,223,247,262,278` và `monitoring/service.ts:543,555,567,591` tạo `title`/`body` ("X timed out", "N orphan processes", "Port N is in use", "CPU use is 91%"). `EventDto` có `type` ổn định (`EVENT_TYPES`, `contracts/notifications.ts:9`) và `data` (cấu trúc nhỏ), `AlertDto` có `kind` – nhưng `title/body/detail` là chuỗi hoàn chỉnh đã lưu. Sự kiện cũ không thể dịch lại; chỉ dịch được theo `type` + `data` khi dữ liệu đủ tham số, còn lại fallback sang `title` gốc.
- Lớp dịch đã có ở web (mô hình để tái dùng): `describeGitError` (`git-model.ts:494`, switch theo `details.errorCode`), `describeRepoError`, `describeFileError`, `describeBindingError`, `describeProfileError/describeBackupError`, `describeWorkflowError`, `describeWorkspaceError`, `describeTerminalError`, `describeSocketError` (`api/terminal-stream.ts:130`), `describeEnvError`, `describeNotificationError`; `git-consequences.ts` (555 dòng, hậu quả thao tác git) và `translateSideLabel` (`git-consequences.ts:541-553`, ours/theirs); `translateNodeReason/Error`, `translateMemberReason`, `shellReasonText`, `historyReasonLabel`. Tất cả hard-code tiếng Việt, mỗi màn một kiểu, và đều rơi về `error.message` (86 chỗ `error.message` ở web) khi không nhận ra mã.
- Kết luận: có thể dịch theo mã cho ~90% lỗi miền (đã có `errorCode`), cần: (a) thêm mã cho execution/project/backup/validation; (b) bỏ regex trên câu tiếng Anh (`translateNodeError`, `translateNodeReason`) bằng mã `reason` có cấu trúc; (c) sự kiện/alert: thêm `titleKey`/`params` (hoặc dựng từ `type` + `data`) và giữ `title` làm fallback; (d) fallback hiển thị: "Mã lỗi + requestId" thay vì en nguyên văn khi locale vi.

## 3. antd, ngày, số, kích thước

- `ThemeProvider.tsx:145`: `<ConfigProvider theme={config}>`, KHÔNG truyền `locale`. antd 6.7 mặc định en_US; `antd/locale/vi_VN` và `en_US` có sẵn, dayjs đi kèm antd (chưa import trực tiếp).
- `<html lang>`: `index.html:2` = `vi`; `ThemeProvider.tsx:105` ép `document.documentElement.lang = 'vi'` mỗi lần render effect → cần chuyển thành giá trị động.
- Lựa chọn người dùng hiện lưu ở `localStorage`: `dwp.ui.theme`, `dwp.ui.density`, `dwp.ui.reducedMotion` (`ThemeProvider.tsx`). Không có đồng bộ giữa tab (không `storage` event/BroadcastChannel). Hồ sơ ứng dụng (`AppProfileSettings`) đã có trường `language: string(2..35)` (`contracts/profiles.ts:17`) nhưng web chưa dùng; `ProfilesTab.tsx:193-197` chỉ áp theme/density khi kích hoạt (`applied` là danh sách khoá tổng quát, `language` sẽ tự có mặt nếu đặt).
- Định dạng thời gian/số/kích thước RẢI RÁC, khoá cứng `vi-VN`, không có module chung:
  - Ngày giờ (8 bản): `environments/env-model.ts:36-39` `formatTimestamp`, `executions/execution-state.ts:100-102`, `projects/ProjectsScreen.tsx:206-207` và `repositories/RepositoriesScreen.tsx:60-61` (trùng `formatUpdated`), `repositories/repo-model.ts:623-626` `formatTagTime`, `repositories/git-model.ts:737-739` `formatCommitTime`, `processes/ProcessesScreen.tsx:294`, `design-system/TerminalPane.tsx:646` (số byte `toLocaleString('vi-VN')` + chữ "byte")
  - Kích thước (3 bản trùng lặp): `processes/process-model.ts:167` `formatBytes`, `settings/settings-model.ts:301` `formatBytes`, `files/files-model.ts:63` `formatSize`
  - Thời lượng: `executions/execution-state.ts:88` `formatDuration` (đơn vị " s"), `overview/overview-model.ts:58` `formatUptime` (có chữ "ngày/giờ/phút" hard-code), `overview-model.ts:53` `formatPercent`; `workflows/workflow-model.ts:654` `runDurationMs`
  - Sắp xếp: `localeCompare(…, 'vi')` ở `env-model.ts:170`, `files-model.ts:115`; chỗ khác `localeCompare` mặc định/`undefined` (`project-view.ts`, `repo-model.ts:559`)
  - Tên file xuất `settings-model.ts:294` dùng ISO (không phụ thuộc locale, đúng).
- Kết luận: tập trung được vào một module `i18n/format.ts` (`formatDateTime/formatDate/formatTime/formatBytes/formatDuration/formatUptime/formatNumber/formatPercent/compareText`) dựa trên `Intl.DateTimeFormat/NumberFormat/RelativeTimeFormat/PluralRules` theo locale hiện hành; thay ~15 hàm trùng lặp.

## 4. Kiến trúc đề xuất

### 4.1 So sánh

| Tiêu chí | Tự viết (0 dependency) | i18next + react-i18next | FormatJS / react-intl |
| --- | --- | --- | --- |
| Bundle (gzip) | ~1–2 KB mã + từ điển | ~14–17 KB + từ điển | ~20–30 KB + parser ICU + từ điển |
| Kiểu cho khoá | Tự động (từ điển là TS, `keyof`) | Cần khai báo `CustomTypeOptions`; kiểm tra tham số yếu | Id là chuỗi, kiểm tra yếu |
| Plural/số/ngày | `Intl.*` thô, đủ cho vi/en | Plugin ICU hoặc `_one/_other` | ICU đầy đủ |
| Tách chunk theo màn | Tự `import()` theo namespace (route đã lazy) | Có sẵn backend lazy | Tự làm |
| Công cụ trích/dịch | Script quét tự viết | Có hệ sinh thái (extract, TMS) | CLI extract tốt nhất |
| Rủi ro | Tự bảo trì ~150 dòng | Thêm dependency (cần user duyệt) | Thêm dependency + học ICU |
| Hợp với hiện trạng | Tốt (2 ngôn ngữ, vi là gốc, model thuần TS) | Khá | Quá tay |

Khuyến nghị: **tự viết**, nhưng giữ API tương thích i18next (`t('ports.owner.managed')`, `t('files.count', { n })`) để có thể đổi sang react-i18next về sau chỉ bằng việc thay adapter. Chỉ chuyển sang thư viện nếu sau này cần > 2 ngôn ngữ, ICU phức tạp hoặc dịch qua TMS.

### 4.2 Thiết kế

- `apps/web/src/i18n/`
  - `locales/vi.ts` là NGUỒN GỐC kiểu: `export const vi = { 'nav.projects': 'Projects', … } as const`; `locales/en.ts`: `export const en: Dictionary = {…}` với `type Dictionary = Record<keyof typeof vi, string>` → thiếu khoá là lỗi typecheck. Từ điển chia theo namespace/màn (`ports.ts`, `repositories.ts`…) để mỗi route lazy chunk chỉ nạp namespace của nó; `common` + `shell` nạp sẵn; `en` nạp `import()` khi chọn.
  - `i18n.ts`: store locale (`getLocale/setLocale/subscribe`) + `translate(key, params)` dùng ngoài React (callback `message.success`, `describeXError`); `I18nProvider` dùng `useSyncExternalStore`.
  - `useT()` → `{ t, locale, format }`; `t(key, { n, name })` với nội suy `{name}` và plural `t.plural('files.count', n)` (chọn khoá `_one/_other` bằng `Intl.PluralRules`; vi chỉ có `other`).
  - `format.ts`: các hàm định dạng ở mục 3, đọc locale hiện hành (hoặc nhận locale tham số cho test thuần).
  - `antd.ts`: `antdLocale = { vi: vi_VN, en: en_US }` + override nhỏ (pagination, "Close"), truyền vào `ConfigProvider locale` (`ThemeProvider.tsx:145`); `validateMessages` cho Form. Bỏ `paginationLocale` tự viết.
- Model thuần (`*-model.ts`): bỏ hằng chuỗi cấp module (`processStatusLabels`, `PRECEDENCE_TEXT`…); trả về khoá/`MessageDescriptor` `{ key, params }` hoặc nhận `t` làm tham số, để vẫn test được không cần React. Test đơn vị chạy với `translate` của locale `vi`.
- Lỗi server: bảng `errorCode → khoá` dùng chung (`i18n/api-errors.ts`) thay 12 hàm `describe*Error` rải rác; fallback hiển thị khi chưa có khoá: khoá chung `error.generic` + `code` + `requestId`, không in `message` tiếng Anh ở locale vi (có nút "chi tiết kỹ thuật" nếu cần).
- Lưu lựa chọn:
  1. Chính: `localStorage['dwp.ui.language']` (cùng cơ chế theme/density, áp ngay, không chờ mạng, tránh nháy).
  2. Hồ sơ ứng dụng: ghi `settings.language` khi lưu hồ sơ, áp khi kích hoạt (thêm nhánh `applied.includes('language')` cạnh theme/density ở `ProfilesTab.tsx:193`); siết `language` thành `z.enum(['vi','en'])` ở contract.
  3. Chưa có "UI preferences" phía server theo người dùng (ứng dụng một người dùng cục bộ), nên không thêm bảng mới; hồ sơ là đủ cho nhu cầu đồng bộ giữa máy.
  4. Mặc định = `vi` cố định (KHÔNG dò `navigator.language`), để e2e (Playwright mặc định `en-US`) và người dùng hiện tại không bị đổi.
- Đồng bộ tab: `window.addEventListener('storage', …)` cho key `dwp.ui.language` (đủ, không cần BroadcastChannel); đổi theme/density chưa đồng bộ – có thể gộp cùng lúc.
- `<html lang>`: set trong provider theo locale (`vi`/`en`); `index.html` giữ `vi`; `<title>` và `aria-label` đi qua `t`. `meta` description nếu có.
- Bộ chọn ngôn ngữ: `Settings > Giao diện` (cạnh Chủ đề/Mật độ, `AppearanceTab.tsx`) + mục trong menu tùy chọn nhanh ở `AppShell.tsx:332` (tùy chọn). Nhãn ngôn ngữ luôn viết bằng chính ngôn ngữ đó ("Tiếng Việt", "English").
- Sắp xếp/so sánh: `compareText` dùng `Intl.Collator(locale)`.
- Thuật ngữ domain (Project, Repository, Execution, Workspace, Terminal…): quyết định cần user (câu hỏi 1). Trong từ điển vi mỗi thuật ngữ là một khoá chung `term.*` để đổi một chỗ.

### 4.3 Chống tái phát lẫn lộn

1. ESLint (`no-restricted-syntax`, không thêm plugin): cấm `JSXText` có chữ cái và `JSXAttribute` `label|title|placeholder|aria-label|okText|cancelText|description|alt` có giá trị `Literal` trong `apps/web/src/**` (trừ `i18n/locales`, `*.test.*`, `DesignSystemGallery`). Bật theo thư mục đã di trú qua `overrides` (ratchet: từng màn chuyển `warn` → `error`).
2. Script `scripts/i18n-scan.mjs` (chạy trong `npm run lint`): quét literal có dấu tiếng Việt và cụm tiếng Anh ngoài `i18n/locales`; so với `scripts/i18n-baseline.json` (số lượng theo file) chỉ cho phép giảm, không tăng.
3. Test đơn vị từ điển (vitest): (a) vi/en cùng bộ khoá; (b) cùng tập placeholder `{x}` và cùng dạng plural; (c) `en` không chứa ký tự tiếng Việt có dấu; (d) không giá trị rỗng/`TODO`; (e) mọi `t('…')` literal trong mã trỏ tới khoá tồn tại (quét tĩnh).
4. E2E "độ thuần ngôn ngữ": một spec chạy mọi route với `en` đặt qua `localStorage`, assert `body.innerText` không khớp `[àáảã…đ]` (trừ vùng dữ liệu người dùng/log), và ngược lại không có từ en nằm trong danh sách đen ("Close", "optional", "No data", "Cancel", "OK"). Cho `vi`: ngoài danh sách thuật ngữ cho phép, báo chuỗi en.
5. Locale giả `qps` (dev-only, ví dụ `[!! Dự án !!]`) để soát bằng mắt chỗ nào chưa qua `t`.
6. Quy ước PR: văn bản mới chỉ qua `t`; checklist `docs/08-ux-governance.md` thêm mục "i18n".

## 5. Kế hoạch di trú (bước nhỏ)

Công: S ≤ 0,5 ngày, M ≈ 1 ngày, L ≈ 2–3 ngày (một dev/agent, đã gồm cập nhật test). Tổng ≈ 11–15 ngày; chuỗi chiếm đại đa số, không phải hạ tầng.

| # | Bước | Công | Ghi chú/rủi ro |
| --- | --- | --- | --- |
| 0 | Hạ tầng: `i18n/` (store, provider, `useT`, `translate`, plural, format), `ConfigProvider locale`, `<html lang>`, key `dwp.ui.language`, tab sync, bộ chọn trong Settings > Giao diện, test từ điển, ESLint + scan script ở chế độ cảnh báo | M | Không đổi giao diện vi |
| 1 | `i18n/format.ts` thay ~15 hàm ngày/size/thời lượng + `localeCompare`; gỡ `paginationLocale` | M | test model có `toLocaleString` kiểm tra chuỗi cụ thể: cần dò |
| 2 | Shell + `App.tsx` + design-system (không gồm Gallery) + panels | M | nhãn nav quyết theo câu hỏi 1; chiếm ~11 dòng e2e nếu đổi |
| 3 | Lớp lỗi: bảng `errorCode → khoá` chung; thêm mã còn thiếu ở server (execution, project, backup, validation); thêm `titleKey/params` cho `EventDto/AlertDto` (tương thích ngược) | L | Chạm contracts + server; cần user duyệt API |
| 4 | Màn nhỏ: overview, notifications, ports, processes, executions, actions | M (mỗi cặp) → L gộp | `Managed/Unmanaged` 16 dòng test |
| 5 | settings, environments, files | L | |
| 6 | terminals, workspaces, workflows (bỏ regex `translateNode*`) | L | |
| 7 | projects | M | |
| 8 | repositories (+advanced, `git-consequences.ts`) | L (2 lần, 2–3 ngày mỗi lần) | 25% khối lượng; nhiều template động và plural |
| 9 | Bản dịch en toàn bộ + soát; spec e2e "độ thuần ngôn ngữ"; bật ESLint `error`; gỡ baseline | M–L | review chất lượng dịch |
| 10 | Dọn: `settings.language` trong profile, mô tả/tài liệu, cập nhật `docs/05-uiux-spec.md` | S | |

Thứ tự lý do: hạ tầng/format/shell trước để thấy khung đổi ngôn ngữ chạy được; lớp lỗi sớm vì nó ảnh hưởng mọi màn; màn nhỏ → lớn để kiểm chứng mẫu rồi mới đụng repositories.

### 5.1 Chi phí test hiện có

- E2E: 21 spec + 7 file hỗ trợ; ~3.060 dòng có chữ Việt, ~3.080 locator `getByRole/Text/Label/Placeholder/Title`; chỉ 11 `getByTestId` → test bám chữ.
- Unit (`apps/web/test`): 41 file, 27 file chứa chữ Việt (~470 dòng).
- Playwright không đặt `locale`/`storageState` (mặc định `en-US`), nên mặc định ngôn ngữ phải cố định `vi`, không theo `navigator.language`.
- Giữ vi làm mặc định và để nguyên văn bản vi ở các bước 0–2, 4–8 (chỉ chuyển chuỗi sang từ điển, giá trị không đổi) → e2e/unit không phải sửa, chúng đóng vai trò bảo vệ hồi quy. Chỉ phát sinh sửa test khi CHỦ ĐỘNG đổi chữ hiển thị: Managed/Unmanaged/Orphan (18 dòng test), tên menu en (Projects 14, Executions 27, Terminals 18, Workspaces 5, Processes 8, Ports 5, Environments 6, Workflows 5, Files 4, Settings 4, Repositories 3 ≈ 100 dòng, một phần là tên riêng nên không tất cả đổi).
- E2E có `en`: thêm 1 spec mới (bước 9), không nhân đôi toàn bộ suite; chạy suite chính luôn với `vi`.
- Máy bận: chia bước nhỏ, mỗi bước chạy `typecheck` + vitest của khu vực + một spec liên quan; chạy full e2e ở cuối bước 8 và 9.

### 5.2 Rủi ro

- Chuỗi động/plural (552 template Việt có `${}`) dễ sai khi tách; cần khoá có tham số, test mẫu.
- Dữ liệu cũ trong DB (sự kiện tiếng Anh) vẫn hiện tiếng Anh ở locale vi nếu không có `type+data`; chấp nhận hoặc backfill.
- Chuỗi lỗi từ git stderr/log/lệnh người dùng là dữ liệu, không dịch (ghi rõ trong UI "đầu ra gốc").
- `git-consequences.ts` văn phong dài, bản en cần soát bởi người hiểu git.
- Từ điển tách chunk: sai tách làm tăng chunk đầu; kiểm tra bằng build.
- Test snapshot/văn bản ngày giờ đổi nếu định dạng lệch `vi-VN` cũ (giữ `vi-VN` làm chuẩn cho vi).

## 6. Câu hỏi cần user quyết

1. Thuật ngữ domain ở locale vi: giữ tiếng Anh (Projects, Executions, Managed…) hay dịch (Dự án, Lần chạy, Do portal quản lý…)? Quyết định này đổi chi phí test (~100 dòng) và cảm giác thống nhất. Đề xuất: giữ danh từ riêng của sản phẩm (Project, Workspace, Repository, Terminal, Execution, Workflow, Commit, Branch), nhưng đồng bộ cách viết (cả menu lẫn tiêu đề), và dịch nhãn trạng thái (Managed/Unmanaged/Orphan/Lost).
2. Tự viết i18n (khuyến nghị, 0 dependency) hay dùng react-i18next (thêm dependency, cần duyệt)?
3. Cho phép sửa server/contracts (mã lỗi thiếu, `titleKey/params` cho sự kiện) trong cùng đợt, hay chỉ làm phía web và để lỗi chưa có mã hiển thị mã chung?
4. Nơi lưu: chỉ `localStorage` + hồ sơ ứng dụng (khuyến nghị) hay muốn bảng cài đặt phía server?
5. Có cần chế độ "tự động theo trình duyệt"? (mặc định hiện đề xuất `vi` cố định.)
6. Mức hoàn thiện bản en: dịch đầy đủ ngay (bước 9) hay cho phép tới đâu dịch tới đó, thiếu thì rơi về vi?
7. Có xử lý định dạng tiền tệ/múi giờ? (hiện chưa dùng; đề xuất không.)
