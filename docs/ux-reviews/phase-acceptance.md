# Nghiệm thu Phase — bản NHÁP chuẩn bị (T068 tổng hợp UX + T070 đối chiếu FR/NFR/SC)

> **T068 và T070 CHƯA đóng.** Đây là bản chuẩn bị: tổng hợp từ báo cáo gate `docs/ux-reviews/*.md`, `docs/STATUS.md`, `specs/001-developer-workspace-portal/{spec,tasks}.md` và grep test/spec trong checkout (2026-11-28). **Không chạy lại** test/Playwright/typecheck khi soạn. Cần trước khi đóng:
> 1. **Lượt e2e đầy đủ cuối** (Ubuntu, `workers: 1`, bản build production cho phần hiệu năng) — số test/xanh ở dưới là số do từng báo cáo ghi, chưa phải một lượt chạy chung.
> 2. **T068:** lượt duyệt cuối của `ui-ux-owner` (phê duyệt toàn bộ ma trận ở mục 1) — chưa có.
> 3. **T070:** chạy typecheck/lint/vitest/Playwright trên **Windows** — CI `.github/workflows/ci.yml` mới có file, chưa chạy thật; mọi mục Windows là **UNVERIFIED**.

Rubric (`docs/08-ux-governance.md` §5), điểm 1–5, mỗi tiêu chí ≥4: 1 Visual hierarchy · 2 Nhất quán DS · 3 Hiệu quả tác vụ · 4 Feedback & states · 5 Phòng ngừa & phục hồi · 6 Bàn phím & a11y · 7 Responsive/density · 8 Hiệu năng cảm nhận. Chuỗi điểm viết theo thứ tự 1–8. Ảnh = `docs/ux-reviews/assets/<thư mục>/` (mỗi màn 8 ảnh: dark/light × 1280/1024/768/390, trừ ghi chú). Matrix = spec Playwright kiểm không tràn ngang + axe WCAG A/AA không lỗi critical/serious theo dark/light × viewport.

## 1. Ma trận màn hình (T068)

| Màn hình | Điểm cuối (1–8) | Ảnh bằng chứng | e2e (mocked / server thật) | Gate |
|---|---|---|---|---|
| Shell + design system + gallery `/_ds` (T013, WP-F) | T013: 5/5/5/5/4/5/5/4 · WP-F (người duyệt wave2b): 4/5/4/4/4/5/4/4 | `t013/` (dark/light × 1280/1024/768, gallery dark 1280; 7 ảnh, không có 390 trong thư mục) | `foundation.spec` (5 test: dark/light 1280/1024/768, bàn phím, palette, mobile nav, gallery axe) | PASS (T013); Wave 2b PASS có điều kiện (điều kiện đã xử lý) |
| Overview `/` (US7) | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/overview-*` | `monitoring-files-backup.spec` (42, ma trận 11 màn) / `-real.spec` (12) | PASS (sau sửa B1/B2) |
| Projects: danh sách, import, chi tiết (US1) | 4/5/5/4/4/4/4/4 (người duyệt wave2b); báo cáo gốc 4 mọi tiêu chí | `projects/` (24) | `projects.spec` (22, gồm hành trình thật SC-001) | PASS có điều kiện → đã xử lý B1/B2 |
| Actions: tab Actions + form cấu hình (US2/Wave 2b) | 4/4/4/5/5/4/4/4 (người duyệt wave2b) | `executions/action-form-*` (form dạng modal); ảnh gốc `actions/` **không có trong checkout** | `executions.spec` (26) / `executions-real.spec` (3). `actions.spec.ts` do báo cáo nhắc **không tồn tại** | PASS (tự chấm) / Wave 2b PASS có điều kiện |
| Executions `/executions`, `/executions/:id` + OutputViewer (US2) | 4/4/4/4/4/4/4/4 (lần 1 tiêu chí 3 = 3) | `executions/` (48) | `executions.spec` (26) / `executions-real.spec` (3) | PASS sau sửa B1 |
| Terminals `/terminals` + profiles + bảng dưới (US3) | 4/4/4/4/4/4/4/5 (lần 1 tiêu chí 5 = 3) | `terminals/` (44: 5 màn × 8 + xác nhận xóa × 4) | `terminals.spec` (28, ma trận dark/light × 4 viewport) / `terminals-real.spec` (10, PTY thật) | PASS sau sửa B1/N1/N2/N3/N7 |
| Processes `/processes`, Ports `/ports` + preflight (US4) | 4/4/4/4/4/4/4/4 (ports tự chấm: tiêu chí 5 = 5) | `processes-ports/` (48) | `processes-ports.spec` (28) / `-real.spec` (4) | PASS |
| Environments `/environments` (Wave 2b/US5) | 4/4/4/4/5/4*/4/4 (*KeyHint Ctrl+N — điều kiện C1) | `environments-git/env-*` (32) | `environments-git.spec` (26) / `-real.spec` (5). `environments.spec.ts` do báo cáo nhắc **không tồn tại** | PASS có điều kiện (Wave 2b) → PASS (US5 sau B1) |
| Settings: Appearance, Profiles, Editors, Backup (US7) + terminal profile | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/settings-*` (40); profile terminal: `terminals/terminals-profiles-*` | `monitoring-files-backup.spec`, `-real.spec`; `terminals.spec` (profiles). `settings.spec.ts` do báo cáo nhắc **không tồn tại** | PASS |
| Files, Notifications (US7) | 4/4/4/4/4/4/4/4 | `monitoring-files-backup/{files-*,notifications}-*` | `monitoring-files-backup.spec`, `-real.spec` | PASS |
| Workspaces, Workflows, Workflow run (US6) | 4/4/4/4/4/4/4/4 | `workspaces-workflows/` (72) | `workspaces-workflows.spec` (28) / `-real.spec` (9) | PASS có điều kiện → đã đáp ứng (F1, F2) |
| Repositories `/repositories` — Git theo project (US5, nay hợp nhất vào Repos) | 4/4/4/4/4/4/4/4 (sau B1) | `environments-git/repo-*` (40) | `environments-git.spec`, `-real.spec` | PASS sau sửa B1 (lần 1 FAIL tiêu chí 5 = 3) |
| ListView dùng chung + Projects edit/duplicate/clone (Phase 9 A, T073/T074) | ≥4 mỗi tiêu chí (không có bảng điểm chi tiết) | `list-views/` (36) | `list-views.spec` (16+ & ma trận 96 tổ hợp Projects) / `projects-clone-real.spec` (4) | PASS có điều kiện → đã sửa B1, C1, N1–N4, N9 |
| Bảng công cụ dưới + status bar (Phase 9 A, T072) | ≥4 mỗi tiêu chí (như trên) | `bottom-panel/` (16: Output/Tasks × 8) | `bottom-panel.spec` (22) | PASS có điều kiện → đã sửa |
| Repos registry: danh sách, thêm/init/clone, remote/branch/tag, sync (Phase 9 B1, T075–T077) | tiêu chí 5: 3 → 4; còn lại ≥4 | `repos/` (96) | `repos.spec` (25) / `repos-git-real.spec` (14, git thật + remote bare cục bộ) | Lần 1 FAIL → PASS có điều kiện |
| Git nâng cao: đồ thị, merge/rebase(-i)/cherry-pick/stash/reflog, xung đột (Phase 9 B2/B3, T078/T079) | như trên | `git-advanced/` (56) | `git-advanced.spec` (30 + ma trận) / `repos-git-real.spec` | Lần 1 FAIL → PASS có điều kiện |

Ghi chú bằng chứng cho T068 (không suy diễn):
- Phủ viewport: mọi ảnh dạng 1280/1024/768 (+390) × dark/light như bảng; riêng `t013/` không có 390, `list-views/` chỉ có tổ hợp chọn lọc (36 ảnh) chứ không đủ 8 ảnh/màn.
- Các spec `actions.spec.ts`, `environments.spec.ts`, `ports.spec.ts`, `settings.spec.ts`, `shell-debt.spec.ts`, `flows/shots/tokens.spec.ts` được báo cáo cũ nhắc nhưng **không có trong `apps/web/e2e/`** → điểm của Actions/Environments/Settings/Ports/Shell-WP-F dựa trên báo cáo, một phần bằng chứng gốc (ảnh `e2e/screenshots/`, gitignored) không còn. Cần ui-ux-owner quyết định: chấp nhận bằng chứng thay thế (spec của US2/US5/US7/US4) hay yêu cầu chạy lại ma trận.
- Phase 9: báo cáo gate chỉ nêu điểm tiêu chí gây chặn; **thiếu bảng điểm 8 tiêu chí đầy đủ** cho nhóm A/B (cần ui-ux-owner điền khi duyệt cuối).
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
- `ui-ux-owner` duyệt cuối ma trận mục 1 (kèm bảng điểm Phase 9 và quyết định về các spec bị thiếu).
- Chạy CI Windows (hoặc máy Windows) rồi chuyển các mục Windows từ UNVERIFIED sang kết quả thật; thêm guard `process.platform` cho test Linux-only.
- Đóng các khoảng trống PARTIAL ưu tiên cao: FR-026/SC-009 (env override secret), FR-010/SC-007 (tìm/copy ở OutputViewer), NFR-004 (`LogStore` mặc định), FR-004/017/015/003.
- T071 (SC-010) cần phiên kiểm thử người thật — xem `usability-test-plan.md`.
