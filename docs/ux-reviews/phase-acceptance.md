# Nghiệm thu Phase — T068 (UX cuối, đã duyệt bởi ui-ux-owner 2026-11-28) + T070 (đối chiếu FR/NFR/SC, bản chuẩn bị)

> **T068: PASS CÓ ĐIỀU KIỆN** (mục 0). **T070 CHƯA đóng** (mục 2 vẫn là bản chuẩn bị, chưa chạy Windows). Nguồn: báo cáo gate `docs/ux-reviews/*.md`, `docs/STATUS.md`, `specs/001-developer-workspace-portal/{spec,tasks}.md`, grep/đối chiếu code trong checkout, **các ảnh bằng chứng đã mở xem** (bottom-panel, list-views, repos, git-advanced, terminals, environments-git, processes-ports) và **một lượt Playwright nhẹ** (mục 0.4). Số test/xanh trong bảng là số do từng báo cáo ghi, chưa phải một lượt chạy chung. Cần trước khi đóng hẳn:
> 1. **Lượt e2e đầy đủ cuối** (Ubuntu, `workers: 1`, bản build production cho phần hiệu năng), kèm `UX_EVIDENCE_DIR` để chụp lại ảnh cũ (điều kiện C1, mục 0.3).
> 2. **T071** (SC-010) cần người thật — chưa có dữ liệu.
> 3. **T070:** chạy typecheck/lint/vitest/Playwright trên **Windows** — CI `.github/workflows/ci.yml` mới có file, chưa chạy thật; mọi mục Windows là **UNVERIFIED**.

Rubric (`docs/08-ux-governance.md` §5), điểm 1–5, mỗi tiêu chí ≥4: 1 Visual hierarchy · 2 Nhất quán DS · 3 Hiệu quả tác vụ · 4 Feedback & states · 5 Phòng ngừa & phục hồi · 6 Bàn phím & a11y · 7 Responsive/density · 8 Hiệu năng cảm nhận. Chuỗi điểm viết theo thứ tự 1–8. Ảnh = `docs/ux-reviews/assets/<thư mục>/` (mỗi màn 8 ảnh: dark/light × 1280/1024/768/390, trừ ghi chú). Matrix = spec Playwright kiểm không tràn ngang + axe WCAG A/AA không lỗi critical/serious theo dark/light × viewport.

## 0. Kết luận duyệt cuối T068 (ui-ux-owner, 2026-11-28)

**Phạm vi bằng chứng của lượt duyệt này (trung thực):** đọc toàn bộ báo cáo gate; mở xem ~20 ảnh thật; đối chiếu spec/mã trong checkout; chạy **một** lượt Playwright (mục 0.4). Không chạy lại cả bộ e2e/vitest; không chạy với screen reader; không chạy Windows. Điểm dưới đây là điểm sau sửa, mỗi tiêu chí ≥4; không tiêu chí nào <4 nên không có màn bị trả về.

### 0.1 Bảng điểm Phase 9 (điền theo yêu cầu mục 1 của bản nháp)

Chuỗi điểm 1–8. Nguồn điểm: báo cáo gate `phase9.md` (chỉ ghi tiêu chí chặn) + ảnh/spec đã xem; lý do nêu cho mọi tiêu chí chạm mức tối thiểu 4 vì còn nợ.

| Tiêu chí | A: bảng dưới + ListView + Projects | B: Repositories + Git nâng cao | Căn cứ chính |
|---|---|---|---|
| 1 Visual hierarchy | 4 | 4 | A: heading ≤20px, hàng chi tiết dày, bộ lọc tách khỏi bảng (ảnh `list-views/`, lượt chạy mới). B: tab ngang + banner trạng thái repo đứng đầu, đồ thị đọc được ở 768 (`git-advanced/graph-light-768`); chi tiết repository có 11 tab (hơi dài, vẫn đọc được) |
| 2 Nhất quán DS | 4 | 4 | A: spec `ListView`/`BottomPanel` đã thêm vào `/_ds` (C1 cũ), nhãn cỡ Nhỏ/Vừa/Lớn/Rất lớn đã thấy trong ảnh mới. B: dùng antd + `ConsequenceDialog`; **trừ**: hex làn đồ thị cứng ngoài token (backlog) |
| 3 Hiệu quả tác vụ | 4 | 4 | A: Build/Run/Stop ≤1 thao tác ở chế độ danh sách/chi tiết/lưới Vừa+; **trừ**: lưới cỡ *Nhỏ* ẩn Build/Run/Stop và đường dẫn (điều kiện C2). B: fetch/pull/push khóa tới khi chọn remote+branch, stage→commit giữ 4 thao tác |
| 4 Feedback & states | 4 | 4 | A: đủ loading/empty/error ở 3 tab bảng dưới + status bar thật ("Đã kết nối / Đang kết nối lại" thấy trong ảnh mới). B: clone có tiến độ + hủy + đóng-vẫn-chạy; **trừ**: ảnh clone-progress chụp *trước* khi bỏ message tiến độ trùng (C1) |
| 5 Phòng ngừa & phục hồi | 4 | 4 (lần 1 = 3) | A: đóng hộp thoại clone nói rõ "clone vẫn chạy nền"; Stop có xác nhận ở bảng dưới. B: B1 đã sửa — bỏ bản nháp xung đột cần `ConsequenceDialog`, mặc định focus "Giữ nguyên"; hủy diệt qua describe→token một lần |
| 6 Bàn phím & a11y | 4 | 4 | A: roving tabindex tab bảng dưới, focus vào/ra panel, resize bằng phím; axe 0. B: đồ thị điều hướng bằng mũi tên/Home/End/PageUp-Down, `role=status` khi đổi thứ tự rebase -i; **chưa kiểm screen reader**; vùng bấm resize handle 7px (UX-7 N7) |
| 7 Responsive/density | 4 | 4 | A: không tràn ngang cả ma trận (lượt chạy mới 48 tổ hợp light xanh); ≤768 có nút mở bảng dưới, Chi tiết → Danh sách có chú thích; **trừ**: toolbar Projects ở 390px chiếm ~4 hàng trước nội dung (N6). B: đồ thị/diff đọc được ở 768; xung đột 3 cột Base/Ours/Theirs cuộn ngang ở 1280 |
| 8 Hiệu năng cảm nhận | 4 | 4 | A: phân trang phía server, tab ẩn không poll, đóng thì không request (spec). B: tải đồ thị theo trang; **trừ**: đồ thị/reflog chưa ảo hóa (backlog) — chấp nhận vì tải theo trang |

### 0.2 Verdict từng màn hình

| Màn hình | Verdict | Ghi chú ngắn |
|---|---|---|
| Shell + DS + `/_ds` (T013) | **PASS** | `foundation.spec` (5 test) có trong cây mã; ảnh T013 cũ 3 viewport (không có 390; 390 do spec + thành phần Phase 9 phủ) |
| Shell/DS "WP-F" (nợ Wave 2b) | **PASS có điều kiện (C3)** | Nhiều thành phần WP-F **không có trong checkout** (xem 0.5) — không thể xác nhận điểm 4/5/4/4/4/5/4/4 của wave2b-gate cho phần này; phần còn tồn tại (tooltip contrast ở `theme.ts`, chord `g`, breadcrumb header) hoạt động trong ảnh |
| Overview `/` | **PASS** | B1/B2 (không khẳng định "0/không xung đột" khi nguồn không đọc được) đã sửa; `monitoring-files-backup.spec` còn |
| Projects (list/import/detail) | **PASS có điều kiện (C1, C2)** | Màn đã thay bằng khung ListView; ảnh `projects/` (2026-11-27) là bản cũ trước ListView; ảnh `list-views/` light đã chụp lại, dark chưa |
| Actions (tab + form) | **PASS** | Bằng chứng thay thế được chấp nhận (mục 0.6) |
| Executions + OutputViewer | **PASS** | Ảnh 2026-11-28 00:55, trước thay đổi shell (C1); logic không đổi |
| Terminals + profiles | **PASS** | PTY thật 10 test; ảnh `terminals/` mới (11:15–11:29) |
| Processes / Ports + preflight | **PASS** | Ghi nhận mới: nhãn trạng thái hiển thị tiếng Anh nguyên văn ("Unmanaged", "Managed") trong UI tiếng Việt; Alert cảnh báo ở light có nền ngà/nâu đục (đã có trong backlog "kiểm màu Alert warning ở theme light"). Không <4 |
| Environments | **PASS** | C1 cũ (KeyHint Ctrl+N) đã xử lý: không còn trong mã. Các phím tắt WP-F #10 (Ctrl+S, Ctrl+Shift+V, Ctrl+E, Del) **không tìm thấy trong mã** `screens/environments` → không tính là bằng chứng |
| Settings | **PASS** | Bằng chứng thay thế chấp nhận (0.6) |
| Files, Notifications | **PASS** | Guard điều hướng dirty được spec phủ (`g o`, bell, Back/Forward — Forward đã kiểm, Back xem backlog) |
| Workspaces, Workflows | **PASS** | SC-003 sát ngưỡng (877–918 ms) cần đo lại trên bản production |
| Repositories (US5 → hợp nhất Repos) | **PASS** | Ảnh `environments-git/repo-*` chụp lại sau rework |
| ListView + Projects edit/duplicate/clone (A) | **PASS có điều kiện (C1, C2)** | |
| Bảng công cụ dưới + status bar (A) | **PASS có điều kiện (C1)** | Ảnh `bottom-panel/` (09:38) trước các sửa N1/N4/N8 → chụp lại trong lượt e2e cuối |
| Repos registry (B) | **PASS có điều kiện (C1)** | Ảnh `repos/clone-progress-*` còn thể hiện câu tiến độ lặp "Receiving objects: 70% — Receiving objects: 70%" (và mock 4 job trùng) — gate đã ghi sửa N5, cần ảnh mới xác nhận |
| Git nâng cao (B) | **PASS có điều kiện (C1)** | Ảnh `git-advanced/` mới (11:36–12:31) đã có nhãn ours/theirs tiếng Việt; thiếu ảnh hộp thoại xác nhận bỏ bản nháp (B1) |

### 0.3 Điều kiện còn lại (không chặn điểm, chặn việc đóng T068 "sạch")

- **C1 — chụp lại ảnh sau sửa.** Trong lượt e2e đầy đủ cuối, chạy với `UX_EVIDENCE_DIR=docs/ux-reviews/assets/<thư mục>` cho: `bottom-panel` (09:38), `list-views` dark (nhãn cỡ còn tiếng Anh; light đã thay), `projects` (22:59 ngày 27, trước ListView), `repos` (clone-progress), `executions`/`processes-ports`/`workspaces-workflows`/`monitoring-files-backup` (shell cũ: chưa có nút bảng dưới ≤768, top-bar chưa sửa 390px), thêm ảnh xác nhận bỏ bản nháp xung đột. Chủ: web-QA/ui-ux-owner.
- **C2 — lưới cỡ "Nhỏ" ẩn Build/Run/Stop** (`ProjectCard` trong `ProjectsScreen.tsx`: `compact ? null : <ProjectQuickActions/>`) và cũng không hiện trạng thái đang chạy. Vi phạm tinh thần SC-002 ở cỡ đó (người dùng tự chọn, các chế độ khác vẫn đủ). **ĐÃ SỬA (2026-11-28):** `ProjectCard` luôn hiển thị `ProjectQuickActions` kể cả cỡ Nhỏ; `list-views.spec` (chuyển chế độ/cỡ) và ma trận `projects list: dark` (48 tổ hợp, overflow + axe) vẫn xanh. Ảnh dark cỡ Nhỏ chưa chụp lại (thuộc C1).
- **C3 — lệch giữa tài liệu và mã (WP-F).** `docs/STATUS.md` (mục `apps/web`, DS/shell) và `wave2b-gate.md` ghi `SecretField`, `ConfirmDialog`, `GuardedButton`, `toast`, `keyChord.ts`, `ProjectCard`, `shell/breadcrumbs.ts`, `shell-debt.spec.ts` và test `theme/toast/shortcuts/SecretField/overview/breadcrumbs`; **không có trong checkout và chưa từng được commit** (`git log --all` rỗng; `design-system/index.ts`, `component-specs.ts` chỉ có 11 mục). `docs/STATUS.md` đã thêm cảnh báo đối chiếu 2026-11-28 (coi mô tả đó là của phiên cũ đã mất, không phải bằng chứng). **Chủ dự án đã chọn (a) ngày 2026-11-28 — C3 đóng.** Phương án đã cân nhắc: (a) thành phần đã thay bằng antd trực tiếp/inline (sửa tài liệu cho khớp), hay (b) mã bị mất (khôi phục). Đến khi xác nhận, điểm "Nhất quán DS = 5" của wave2b-gate không được dùng; điểm T013 và Phase 9 ở trên không phụ thuộc.
- **C4 — screen reader thật** (NVDA/VoiceOver/Orca) chưa kiểm ở bất kỳ màn nào; chỉ axe + `aria-*` được assert.

### 0.4 Lượt kiểm trực quan nhẹ (đã chạy, 1 lượt)

`UX_EVIDENCE_DIR=<tmp> PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts apps/web/e2e/list-views.spec.ts -g "projects list: light"` → **1 passed (4,5 phút)**: Projects light × 3 chế độ × 4 cỡ × 4 viewport = 48 tổ hợp, không tràn ngang, axe WCAG A/AA/2.2 AA không lỗi critical/serious. 18 ảnh mới đã **ghi đè** `docs/ux-reviews/assets/list-views/projects-light-*` (bằng chứng sau sửa: nhãn Nhỏ/Vừa/Lớn/Rất lớn; status bar thật; nút bảng dưới ở 768/390; chú thích "Chi tiết chỉ khả dụng từ 769px"; top-bar 390px không tràn). Từ ảnh phát hiện C2 và xác nhận N5/N6 (thẻ Nhỏ xuống dòng nút ghim; toolbar 390 cao) là có thật nhưng không <4.

### 0.5 Phát hiện về bằng chứng cũ

Các báo cáo wave2b (`wave2b-gate.md`, `actions.md`, `environments.md`, `ports.md`, `settings.md`) mô tả spec/tệp **chưa từng được commit** (`actions.spec`, `environments.spec`, `ports.spec`, `settings.spec`, `shell-debt.spec`, `flows/shots/tokens.spec`; `git log --all` không thấy) và ảnh gitignored không còn. Vì vậy điểm của các màn này chỉ được giữ khi có bằng chứng thay thế trong cây mã (0.6); phần chỉ có ở spec đã mất (WP-F, phím tắt Environments, chord tab Actions) **không** được tính.

### 0.6 Quyết định về "bằng chứng thay thế" (spec còn thiếu)

| Spec bị nhắc nhưng không tồn tại | Bằng chứng tương đương hiện có | Quyết định |
|---|---|---|
| `actions.spec` (form + tab Actions) | `executions.spec` (26: form action dạng modal, overflow + axe dark/light × 4 viewport, chạy/hủy/đồng thời), `executions-real.spec` (3), `projects.spec` (22: tab Actions, Run/Stop, xóa bị chặn), `environments-git.spec` (chọn env profile trong form, thiếu biến bắt buộc), `processes-ports.spec` (form sửa/xóa cổng), `list-views.spec`, unit `web/actions/action-form.test` | **CHẤP NHẬN.** Không còn bằng chứng cho: phím tắt tab Actions (`e`, `Del`, `Alt+↑↓`), `GuardedButton`/chord (C2/C3 cũ của wave2b) — các mục này thuộc C3, không tính điểm |
| `environments.spec` | `environments-git.spec` (13 test màn Environments: cây kế thừa, chu trình, secret che/hiện + audit, tắt cờ secret bị chặn, xóa có xác nhận kèm số lượng, preview nguồn từng khóa, export/import, loading/empty/error + ma trận overflow+axe dark/light × 4), `environments-git-real.spec` (5, server thật), vitest `web/environments/env-model` | **CHẤP NHẬN** |
| `ports.spec` | `processes-ports.spec` (28: ports, kiểm tra cổng + gợi ý, binding CRUD/conflict, preflight 2 thao tác, loading/empty/error, card ≤768, ma trận axe) + `processes-ports-real.spec` (4) | **CHẤP NHẬN** |
| `settings.spec` | `monitoring-files-backup.spec` (42: appearance, profiles, editors, export/import/restore, backups, ma trận 11 màn) + `-real.spec` (12), `terminals.spec` (profile terminal) | **CHẤP NHẬN** |
| `shell-debt.spec` (WP-F) | `foundation.spec` (5: ma trận shell dark/light × 4 viewport, bàn phím, palette, mobile nav, gallery axe) + `list-views.spec` (nút bảng dưới ≤768, status bar thật) | **CHẤP NHẬN MỘT PHẦN** cho shell/T013; **KHÔNG chấp nhận** cho các mục WP-F không còn thấy trong mã (C3) |
| `flows/shots/tokens.spec` | ma trận overflow+axe nằm trong từng spec màn hình (bảng mục 1); contrast token: 188 cặp theo `uxl-prototypes.md` (chưa tái chạy) | **CHẤP NHẬN** |

Không yêu cầu chạy lại ma trận cho các màn này ngoài lượt e2e đầy đủ cuối (C1).

### 0.7 Backlog UX-7 gộp (không chặn)

- **Chung/shell/DS:** bundle JS ban đầu lớn (~823 kB); `/_ds` thiếu `TerminalPane`, `OutputViewer`, Header/breadcrumb; palette `#` tối đa 100 project; skip link che nội dung khi focus; nhãn trạng thái tiếng Anh nguyên văn (Managed/Unmanaged…); chuỗi tiếng Anh do server trả hiện nguyên văn (editor `unavailableReason`, `consequences`/`errors` của restore); Alert warning ở light cần kiểm màu; khoảng cách cứng ngoài token (Processes).
- **Nhóm A:** N5 cỡ Nhỏ chưa thật dày + nút ghim xuống dòng; **C2** Run/Stop ở lưới Nhỏ; N6 toolbar Projects 390px (gom bộ lọc vào popover); N7 vùng bấm resize handle 7px; N8 panel lưu `open` bật Drawer mobile ngay khi tải; N10 vặt ("Modules (0)" khi tải, Enter không submit drawer, hoàn tác lưu trữ, cổng module Input vs InputNumber); giữ bộ lọc khi quay lại từ chi tiết.
- **Nhóm B:** hint hậu quả cho `prune` và "kèm tag"; mất nháp khi đổi tab; Popconfirm xóa nhánh không-force; liệt kê tối đa 20 commit ("và N commit nữa"); hex làn đồ thị ngoài token; ảo hóa đồ thị/reflog; kéo-thả rebase -i; UI blame; token đổi đích báo "invalid" thay "stale".
- **Terminals:** SR mode khó thấy; màu xterm hex cứng; phím đặc biệt trên màn nhỏ; dọn phiên `lost`, chấm trạng thái tab, phím tắt toàn cục mở/split, vùng bấm 24px ≤768.
- **Executions/Projects/Environments/Ports/Workspaces/Files:** đa số N-mục đã ghi trong từng báo cáo (giữ bộ lọc, trùng hàng đợi/lịch sử, `OutputViewer` vào DS, Esc/X form dirty cần xác nhận, mất nháp biến khi đổi profile, phím tắt `G`, số process con khi dừng, `startTicks` null, hoàn tác "Đổi cổng", F3 cảnh báo thoát editor workflow, F4 hoàn tác xóa node, F9 phím tắt Workspaces/Workflows, F10 endpoint tổng hợp status, RestorePanel cuộn/focus, kiểm Back khi dirty ở Files).

### 0.8 Cần người thật / Windows

- **T071 (SC-010):** cần ≥3 người thử thật theo `usability-test-plan.md`; `usability-results.md` vẫn trống — **chưa kiểm chứng**.
- **Screen reader thật** (C4) và **IME/WebGL xterm**.
- **Windows:** toàn bộ UNVERIFIED (ConPTY, symlink/`mkfifo`, `taskkill`, Processes/Ports trả 501 nên UI phải hiển thị trạng thái "không hỗ trợ" — cần xem thật), CI chưa chạy.

## 1. Ma trận màn hình (T068)

| Màn hình | Điểm cuối (1–8) | Ảnh bằng chứng | e2e (mocked / server thật) | Gate |
|---|---|---|---|---|
| Shell + design system + gallery `/_ds` (T013, WP-F) | T013: 5/5/5/5/4/5/5/4 · WP-F (người duyệt wave2b): 4/5/4/4/4/5/4/4 | `t013/` (dark/light × 1280/1024/768, gallery dark 1280; 7 ảnh, không có 390 trong thư mục) | `foundation.spec` (5 test: dark/light 1280/1024/768, bàn phím, palette, mobile nav, gallery axe) | **T068: PASS (T013); WP-F PASS có điều kiện (C3)** |
| Overview `/` (US7) | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/overview-*` | `monitoring-files-backup.spec` (42, ma trận 11 màn) / `-real.spec` (12) | **T068: PASS** |
| Projects: danh sách, import, chi tiết (US1) | 4/5/5/4/4/4/4/4 (người duyệt wave2b); báo cáo gốc 4 mọi tiêu chí | `projects/` (24) | `projects.spec` (22, gồm hành trình thật SC-001) | **T068: PASS có điều kiện (C1 ảnh cũ, C2)** |
| Actions: tab Actions + form cấu hình (US2/Wave 2b) | 4/4/4/5/5/4/4/4 (người duyệt wave2b) | `executions/action-form-*` (form dạng modal); ảnh gốc `actions/` **không có trong checkout** | `executions.spec` (26) / `executions-real.spec` (3). `actions.spec.ts` do báo cáo nhắc **không tồn tại** | **T068: PASS** (bằng chứng thay thế chấp nhận, 0.6) |
| Executions `/executions`, `/executions/:id` + OutputViewer (US2) | 4/4/4/4/4/4/4/4 (lần 1 tiêu chí 3 = 3) | `executions/` (48) | `executions.spec` (26) / `executions-real.spec` (3) | **T068: PASS** |
| Terminals `/terminals` + profiles + bảng dưới (US3) | 4/4/4/4/4/4/4/5 (lần 1 tiêu chí 5 = 3) | `terminals/` (44: 5 màn × 8 + xác nhận xóa × 4) | `terminals.spec` (28, ma trận dark/light × 4 viewport) / `terminals-real.spec` (10, PTY thật) | **T068: PASS** |
| Processes `/processes`, Ports `/ports` + preflight (US4) | 4/4/4/4/4/4/4/4 (ports tự chấm: tiêu chí 5 = 5) | `processes-ports/` (48) | `processes-ports.spec` (28) / `-real.spec` (4) | **T068: PASS** |
| Environments `/environments` (Wave 2b/US5) | 4/4/4/4/5/4*/4/4 (*KeyHint Ctrl+N — điều kiện C1) | `environments-git/env-*` (32) | `environments-git.spec` (26) / `-real.spec` (5). `environments.spec.ts` do báo cáo nhắc **không tồn tại** | **T068: PASS** |
| Settings: Appearance, Profiles, Editors, Backup (US7) + terminal profile | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/settings-*` (40); profile terminal: `terminals/terminals-profiles-*` | `monitoring-files-backup.spec`, `-real.spec`; `terminals.spec` (profiles). `settings.spec.ts` do báo cáo nhắc **không tồn tại** | **T068: PASS** |
| Files, Notifications (US7) | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/{files-*,notifications}-*` | `monitoring-files-backup.spec`, `-real.spec` | **T068: PASS** |
| Workspaces, Workflows, Workflow run (US6) | 4/4/4/4/4/4/4/4 | `workspaces-workflows/` (72) | `workspaces-workflows.spec` (28) / `-real.spec` (9) | **T068: PASS** |
| Repositories `/repositories` — Git theo project (US5, nay hợp nhất vào Repos) | 4/4/4/4/4/4/4/4 (sau B1) | `environments-git/repo-*` (40) | `environments-git.spec`, `-real.spec` | **T068: PASS** |
| ListView dùng chung + Projects edit/duplicate/clone (Phase 9 A, T073/T074) | 4/4/4/4/4/4/4/4 (mục 0.1, cột A) | `list-views/` (36) | `list-views.spec` (16+ & ma trận 96 tổ hợp Projects) / `projects-clone-real.spec` (4) | **T068: PASS có điều kiện (C1, C2)** |
| Bảng công cụ dưới + status bar (Phase 9 A, T072) | 4/4/4/4/4/4/4/4 (mục 0.1, cột A) | `bottom-panel/` (16: Output/Tasks × 8) | `bottom-panel.spec` (22) | **T068: PASS có điều kiện (C1)** |
| Repos registry: danh sách, thêm/init/clone, remote/branch/tag, sync (Phase 9 B1, T075–T077) | 4/4/4/4/4/4/4/4 (mục 0.1, cột B; tiêu chí 5: 3 → 4) | `repos/` (96) | `repos.spec` (25) / `repos-git-real.spec` (14, git thật + remote bare cục bộ) | **T068: PASS có điều kiện (C1)** |
| Git nâng cao: đồ thị, merge/rebase(-i)/cherry-pick/stash/reflog, xung đột (Phase 9 B2/B3, T078/T079) | 4/4/4/4/4/4/4/4 (mục 0.1, cột B) | `git-advanced/` (56) | `git-advanced.spec` (30 + ma trận) / `repos-git-real.spec` | **T068: PASS có điều kiện (C1)** |

Ghi chú bằng chứng cho T068 (không suy diễn):
- Phủ viewport: mọi ảnh dạng 1280/1024/768 (+390) × dark/light như bảng; riêng `t013/` không có 390, `list-views/` chỉ có tổ hợp chọn lọc (36 ảnh) chứ không đủ 8 ảnh/màn.
- Các spec `actions.spec.ts`, `environments.spec.ts`, `ports.spec.ts`, `settings.spec.ts`, `shell-debt.spec.ts`, `flows/shots/tokens.spec.ts` được báo cáo cũ nhắc nhưng **không có trong `apps/web/e2e/`** → điểm của Actions/Environments/Settings/Ports/Shell-WP-F dựa trên báo cáo, một phần bằng chứng gốc (ảnh `e2e/screenshots/`, gitignored) không còn. **Đã quyết định ở mục 0.6**: chấp nhận bằng chứng thay thế cho Actions/Environments/Ports/Settings; chấp nhận một phần cho Shell/WP-F (điều kiện C3). Các spec đó chưa từng được commit.
- Phase 9: bảng điểm 8 tiêu chí đã điền ở mục 0.1 (ui-ux-owner, dựa trên báo cáo gate + ảnh + một lượt Playwright).
- Chưa kiểm **screen reader thật** ở bất kỳ màn nào; axe chỉ bắt phần tự động. Contrast kiểm từ token (188 cặp, 0 FAIL, 1 ngoại lệ ANSI có chủ ý — `uxl-prototypes.md`).
- Backlog UX-7 mở ở mọi báo cáo (không chặn); tổng hợp ở các file `terminals.md`, `phase9.md`, `executions.md`, … Bundle JS ban đầu vẫn lớn (nợ hiệu năng đã ghi ở T013).

## 2. Đối chiếu FR/NFR/SC (T070 — chuẩn bị)

Trạng thái: **VERIFIED** = có test/spec tự động thật (đã grep tên file trong checkout) và số liệu xanh ghi ở STATUS/báo cáo, **chỉ Ubuntu** · **PARTIAL** · **NOT IMPLEMENTED** (phần chưa làm, nêu rõ) · **UNVERIFIED (Windows)** áp dụng cho mọi mục VERIFIED vì chưa chạy Windows; riêng cột Windows ghi khác biệt đã biết. Viết tắt: `core/ host/ mod/ stor/` = `packages/{core,host,modules,storage}/test/`; `srv/` = `apps/server/test/`; `web/` = `apps/web/test/`; `X.spec`/`X-real.spec` = Playwright mocked/thật trong `apps/web/e2e/`.

| ID | Tóm tắt | Trạng thái (Ubuntu) | Windows | Bằng chứng / phần chưa làm |
|---|---|---|---|---|
| FR-001 | CRUD/lưu trữ project, xóa record giữ file | VERIFIED | UNVERIFIED | `mod/projects/service.test`, `srv/projects/routes.test`, `web/projects/project-edit.test`, `projects.spec` (real: xóa record, file còn) |
| FR-002 | Phát hiện/nhập project, không ghi đè | VERIFIED | UNVERIFIED | `core/projects/detect.test`, `mod/projects/detector.test`, `projects.spec` |
| FR-003 | Tìm/lọc/sắp xếp/nhóm/yêu thích/ghim | PARTIAL | UNVERIFIED | `web/projects/project-view.test`, `web/design-system/list-model.test`, `projects.spec`, `list-views.spec`. **NOT IMPLEMENTED:** favorite/pin cho module (`ProjectModuleSchema` chỉ name/path/kind/defaultPort) |
| FR-004 | Cấu hình action đầy đủ trường | PARTIAL | UNVERIFIED | `srv/executions/routes.test`, `web/actions/action-form.test`, `executions.spec`. **NOT IMPLEMENTED:** prerequisite, follow-up, điều kiện kết quả, đích output, cờ xác nhận |
| FR-005 | Chạy đồng thời/tuần tự, hàng đợi, giới hạn | VERIFIED | UNVERIFIED | `core/executions/scheduler.test`, `mod/executions/service.test`, `executions-real.spec`. Giới hạn chỉ chỉnh bằng env `DWP_MAX_CONCURRENT_EXECUTIONS` (không có UI) |
| FR-006 | 8 trạng thái, chặn chuyển không hợp lệ | VERIFIED | UNVERIFIED | `core/executions/state-machine.test`, `web/executions/execution-state.test`, `executions.spec` |
| FR-007 | stdout/stderr tách, exit, thời lượng, live+lịch sử | VERIFIED | UNVERIFIED | `mod/executions/{log-store,execution-runner}.test`, `host/process/runner.test`, `executions-real.spec`. Nợ: live qua WS thật chưa e2e (mocked chạy polling); log tải về trộn hai kênh |
| FR-008 | Hủy/timeout/retry/rerun, dừng cả cây | VERIFIED | UNVERIFIED (kill kiểu `taskkill` khác) | `host/process/terminator.test`, `mod/executions/{execution-runner,service}.test`, `executions-real.spec`, `workspaces-workflows-real.spec` |
| FR-009 | Terminal PTY thật, tab, split, kết nối lại | VERIFIED | UNVERIFIED (ConPTY chưa kiểm) | `host/terminal/pty.test`, `mod/terminals/service.test`, `srv/terminals/routes.test`, `srv/realtime/terminals.test`, `web/terminals/*`, `terminals.spec`, `terminals-real.spec` |
| FR-010 | Tìm/lọc/tạm dừng/copy/tải/ANSI output | PARTIAL | UNVERIFIED | Terminal đủ: `terminals.spec`, `terminals-real.spec`. Output execution: lọc kênh/tạm dừng/tải (`executions.spec`, `web/executions/output-model.test`). **NOT IMPLEMENTED:** tìm kiếm văn bản, copy, ANSI trong `OutputViewer` của execution |
| FR-011 | Xem process, cây, tài nguyên, orphan/lost | VERIFIED | **Không hỗ trợ (501)** | `host/process/inspector.test`, `mod/processes/service.test`, `srv/processes/routes.test`, `processes-ports-real.spec` |
| FR-012 | Không kill unmanaged nếu chưa xác nhận | VERIFIED | UNVERIFIED | `mod/processes/service.test`, `host/process/terminator.test`, `processes-ports-real.spec` |
| FR-013 | Xem/kiểm tra cổng, cảnh báo xung đột, gợi ý | VERIFIED | **Không hỗ trợ (501)** | `host/ports/inspector.test`, `mod/ports/service.test`, `processes-ports.spec`, `processes-ports-real.spec` |
| FR-014 | Git đọc/ghi, thao tác hủy diệt cần xác nhận | VERIFIED | UNVERIFIED | `host/git/cli.test`, `host/git/urls.test`, `mod/git/{safety,advanced-ops,advanced-read,rebase-interactive,remotes}.test`, `mod/repos/repos.test`, `srv/git/{routes,advanced-routes}.test`, `srv/repos/routes.test`, `environments-git(-real).spec`, `repos.spec`, `git-advanced.spec`, `repos-git-real.spec`, `projects-clone-real.spec` |
| FR-015 | Profile env, kế thừa, env file, override | PARTIAL | UNVERIFIED | `core/environments/resolver.test`, `mod/environments/service.test`, `srv/environments/routes.test`, `web/environments/env-model.test`. **NOT IMPLEMENTED:** UI sửa biến project/action, env file, layer workspace (chỉ API) |
| FR-016 | Secret che trong view/snapshot/log/history | VERIFIED | UNVERIFIED | `mod/environments/execution-environment.test`, `srv/environments/routes.test`, `environments-git-real.spec`. Phạm vi: biến gắn cờ secret + mẫu tên; override action/member không có cờ |
| FR-017 | Workspace, phụ thuộc, readiness, start/stop thứ tự | PARTIAL | UNVERIFIED | `core/workspaces/dependency-graph.test`, `mod/workspaces/service.test`, `srv/workspaces/routes.test`, `workspaces-workflows(-real).spec`. **NOT IMPLEMENTED:** readiness bằng health/port check (chỉ theo trạng thái execution) |
| FR-018 | Workflow tuần tự/song song, điều kiện, retry | VERIFIED | UNVERIFIED | `core/workflows/engine.test`, `mod/workflows/service.test`, `srv/workflows/routes.test`, `workspaces-workflows-real.spec` |
| FR-019 | Workflow chỉ chạy local | VERIFIED | UNVERIFIED | `core/workflows/engine.test`, `workspaces-workflows-real.spec` (target từ xa bị từ chối) |
| FR-020 | Dashboard tổng quan, lỗi gần đây, cảnh báo | VERIFIED | UNVERIFIED (metric `/proc` → `unavailable`) | `srv/analytics/routes.test`, `mod/monitoring/service.test`, `web/overview/overview-model.test`, `monitoring-files-backup(-real).spec` |
| FR-021 | Duyệt/sửa file, bản sao phục hồi, editor ngoài | VERIFIED | UNVERIFIED | `host/files/guard.test`, `mod/files/{service,editor}.test`, `srv/files/routes.test`, `monitoring-files-backup(-real).spec` |
| FR-022 | Thông báo in-app, desktop opt-in | VERIFIED | UNVERIFIED | `mod/notifications/{service,delivery}.test`, `web/notifications/browser-notify.test`, `monitoring-files-backup-real.spec` (denied). Desktop mới kiểm bằng stub `Notification` |
| FR-023 | Profile ứng dụng và profile terminal | VERIFIED | UNVERIFIED | `mod/profiles/service.test`, `srv/profiles/routes.test`, `stor/terminals/repository.test`, `srv/terminals/routes.test`, `terminals.spec` (profiles, unavailable shells), `terminals-real.spec` (missing shell không thay thế) |
| FR-024 | Export/import cấu hình | VERIFIED | UNVERIFIED | `mod/backup/{restore,runtime}.test`, `srv/backup/routes.test`, `monitoring-files-backup-real.spec`. Snapshot **không gồm** profile terminal (chưa có trong `BACKUP_TABLES`) và lịch sử chạy |
| FR-025 | Backup/restore xác nhận, rollback khi lỗi | VERIFIED | UNVERIFIED | `mod/backup/restore.test`, `stor/backups/repository.test`, `srv/backup/routes.test`, `monitoring-files-backup-real.spec` |
| FR-026 | Export mặc định không secret | PARTIAL | UNVERIFIED | `srv/backup/routes.test`, `mod/backup/restore.test`: secret gắn cờ bị loại. **Chưa đạt:** `env_overrides_json` của action/member vẫn xuất nguyên văn (không cờ; UI chỉ cảnh báo) |
| FR-027 | Loading/empty/error/offline/unavailable | PARTIAL | UNVERIFIED | Có trong spec mocked các màn US1–US7 và Terminals. Chưa rà riêng trạng thái các màn Phase 9 (`repos.spec`, `git-advanced.spec`, `list-views.spec`, `bottom-panel.spec`); chờ T068 |
| NFR-001 | Ứng dụng local, một người dùng | VERIFIED | UNVERIFIED | `srv/security/local-session.test`; `config.ts` cố định bind `127.0.0.1` (không có test bind riêng) |
| NFR-002 | Phiên local, từ chối Origin/Host lạ | VERIFIED | UNVERIFIED | `srv/security/local-session.test`, "requires the local session" ở `srv/{environments,git}/routes.test`; handshake WS có test cho terminal: `srv/realtime/terminals.test` ("refuses the upgrade without a session cookie or from a foreign origin"); `/ws` dùng chung hook, **chưa có test handshake riêng cho các topic khác** |
| NFR-003 | File trong root cho phép, chặn traversal/symlink | VERIFIED | UNVERIFIED (symlink/`mkfifo` POSIX) | `host/files/guard.test`, `mod/files/service.test`, `monitoring-files-backup-real.spec` |
| NFR-004 | ≥10k dòng/s, giữ tới 1 triệu dòng | PARTIAL | UNVERIFIED | `mod/performance/output.test` (ingest 145–267k dòng/s, 1M dòng); `performance.spec` (200k dòng, render ≤2000). Runtime 8 MiB×16 ≈ 1,08M dòng đạt, nhưng **`LogStore` mặc định ≈42k dòng không đạt**; độ trễ UI khi lọc sát ngưỡng 1 s (2/3 lần đạt) |
| NFR-005 | Hỗ trợ Windows và Ubuntu | PARTIAL | **UNVERIFIED** | Ubuntu: vitest + Playwright (gồm PTY thật). Windows: CI chưa chạy; process/ports 501; test Linux-only chưa có guard `process.platform` (`docs/13`) |
| NFR-006 | Dùng được từ 768 px, tối ưu ≥1024 | PARTIAL | UNVERIFIED | Ma trận 1280/1024/768(+390) trong spec từng màn (bảng mục 1); chờ T068 duyệt cuối |
| NFR-007 | Contrast, bàn phím, focus, không chỉ dùng màu | PARTIAL | UNVERIFIED | axe 0 critical/serious trên ma trận; trạng thái có nhãn chữ; contrast token 188 cặp. **Chưa kiểm screen reader thật**; chờ T068 |
| NFR-008 | Đóng/làm mới trình duyệt không giết process | VERIFIED | UNVERIFIED | `performance.spec` (14 lần reload, process vẫn `running`, cùng pid), `mod/performance/output.test`. Ngoài yêu cầu: backend restart → process cũ thành `orphan`, không re-adopt |
| NFR-009 | Nói rõ khi không khôi phục/gửi được | VERIFIED | UNVERIFIED | `unavailable`/`last-known` (`web/api/monitoring-files-backup.test`, `monitoring-files-backup.spec`), log cắt, thông báo `denied` (`web/notifications/browser-notify.test`), terminal `lost`/`exited`/`truncated` (`terminals.spec`, `terminals-real.spec`) |
| SC-001 | Import→chạy thành công <60 s, ≤8 thao tác | VERIFIED | UNVERIFIED | `projects.spec` (real): 5 thao tác, <60 s |
| SC-002 | Build/Run/Stop ≤1 thao tác từ listing, ≤3 từ màn khác | PARTIAL | UNVERIFIED | Listing ≤1: `projects.spec`. "≤3 từ màn khác": chưa có test khẳng định |
| SC-003 | Workspace 5 service một lần bấm, trạng thái ≤1 s | VERIFIED | UNVERIFIED | `workspaces-workflows-real.spec` (877–918 ms — **sát ngưỡng**, bản dev), `mod/workspaces/service.test` |
| SC-004 | Từ alert tới dòng lỗi đầu ≤2 thao tác, 5 s | VERIFIED | UNVERIFIED | `monitoring-files-backup-real.spec`, `srv/analytics/routes.test`, `mod/notifications/first-error.test` |
| SC-005 | Giải quyết xung đột cổng ≤2 thao tác | VERIFIED | **Không hỗ trợ (501)** | `processes-ports-real.spec`, `processes-ports.spec` |
| SC-006 | Stage+commit ≤4 thao tác, không mất thay đổi âm thầm | VERIFIED | UNVERIFIED | `environments-git-real.spec`, `mod/git/safety.test` |
| SC-007 | Tìm/copy/tải 1M dòng, 95% tìm ≤1 s | PARTIAL | UNVERIFIED | Lớp server: đọc/lọc p95 43–76 ms, tải 132 MiB 321–696 ms (`mod/performance/output.test`). **NOT IMPLEMENTED** ở UI execution: tìm/copy văn bản (terminal có tìm/copy nhưng không đo 1M dòng) |
| SC-008 | Reload thấy process đang chạy ≤2 s | VERIFIED | UNVERIFIED | `performance.spec` (bundle production, trung vị 746–911 ms, p95 ≤1370 ms); `mod/performance/output.test`. Biên/không đạt trên Vite dev nên chỉ tính bản production |
| SC-009 | Backup khôi phục đủ, export mặc định 0 secret | PARTIAL | UNVERIFIED | Restore chính xác + rollback: `mod/backup/restore.test`, `monitoring-files-backup-real.spec`; 0 secret gắn cờ: `srv/backup/routes.test`. Chưa đạt 100% do env override không cờ (FR-026) |
| SC-010 | ≥80% người thử hoàn thành 5 hành trình | **UNVERIFIED (chưa có dữ liệu)** | — | T071 chưa hoàn tất: có kế hoạch `usability-test-plan.md` + file trống `usability-results.md`; **cần người thật** |
| SC-011 | Mọi màn ≥4/5, axe sạch, 768/1024/1280 | PARTIAL | UNVERIFIED | Mục 1: mọi gate PASS/PASS có điều kiện (≥4 sau sửa), axe 0 critical/serious; thiếu bảng điểm đầy đủ Phase 9, thiếu screen reader thật, T068 chưa duyệt cuối |

### Tổng kết (47 mục: 27 FR + 9 NFR + 11 SC; đếm tự động từ bảng trên)
- **VERIFIED (Ubuntu): 31** — FR 20, NFR 5 (001, 002, 003, 008, 009), SC 6 (001, 003, 004, 005, 006, 008).
- **PARTIAL: 15** — FR 7 (003, 004, 010, 015, 017, 026, 027), NFR 4 (004, 005, 006, 007), SC 4 (002, 007, 009, 011).
- **NOT IMPLEMENTED toàn phần: 0** (nhưng có phần chưa làm bên trong các mục PARTIAL, ghi ở cột cuối).
- **UNVERIFIED: 1** — SC-010 (cần người thật). Ngoài ra **mọi** mục VERIFIED/PARTIAL đều UNVERIFIED trên Windows.
- 31 + 15 + 1 = 47.
- Bảng này **khớp** bảng T070 đã đồng bộ trong `docs/STATUS.md` (31 / 15 / 0 / 1). Gốc ban đầu của STATUS là 26 / 19 / 1 / 1; thay đổi do US3 (FR-009, FR-023, NFR-009) và do `performance.spec.ts` đã commit + số đo T067 (NFR-008, SC-008).

## 3. Việc còn lại để đóng T068/T070
- Chạy lượt e2e đầy đủ cuối + typecheck/lint/vitest (Ubuntu); ghi số liệu vào STATUS; xác nhận lại các mục VERIFIED dựa trên báo cáo cũ (đặc biệt `performance.spec` trên bản production).
- ~~`ui-ux-owner` duyệt cuối ma trận mục 1~~ — **đã duyệt (mục 0): PASS có điều kiện**; còn điều kiện C1–C4 (chụp lại ảnh cũ, lưới cỡ Nhỏ ẩn Run/Stop, lệch tài liệu–mã WP-F, screen reader).
- Chạy CI Windows (hoặc máy Windows) rồi chuyển các mục Windows từ UNVERIFIED sang kết quả thật; thêm guard `process.platform` cho test Linux-only.
- Đóng các khoảng trống PARTIAL ưu tiên cao: FR-026/SC-009 (env override secret), FR-010/SC-007 (tìm/copy ở OutputViewer), NFR-004 (`LogStore` mặc định), FR-004/017/015/003.
- T071 (SC-010) cần phiên kiểm thử người thật — xem `usability-test-plan.md`.
