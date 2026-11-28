# STATUS — Developer Workspace Portal (tóm tắt cho phiên làm việc sau)

**Cập nhật:** 2026-11-28 (thêm US3 Terminals, Phase 9, kế hoạch usability, bản nháp `phase-acceptance.md`; T037/T072–T080 đã đóng, **T068/T070/T071 còn mở**) · Ubuntu, Node.js `v22.22.1`, npm `9.2.0`. Checkout hiện tại bắt đầu từ tài liệu; source mới được triển khai theo kế hoạch Specify, không kế thừa sản phẩm Windows được mô tả trong các báo cáo cũ.

**Báo cáo lịch sử 2026-11-22:** Phase 0, UX-0, Phase 1 (Wave 1 + UX-1), Phase 2 backend, Phase 2 web (Wave 2b) và WP-F được ghi là hoàn tất; UX gate PASS có điều kiện. Phase 3 được ghi là bước kế tiếp.

## Đối chiếu FR/NFR/SC (T070, 2026-11-28)
Cơ sở: đọc `spec.md`, `tasks.md` (bảng truy vết), báo cáo UX gate, grep code/test; **không chạy lại** test/Playwright/CI trong lần đối chiếu này (số liệu xanh lấy từ các mục US1–US7/T067 bên dưới). Windows: `.github/workflows/ci.yml` mới có file, **chưa chạy**. Trạng thái: **Đã kiểm chứng** = có test tự động xanh trên Ubuntu · **Một phần** = làm một phần / chỉ mocked / chưa đo đủ · **Chưa làm** · **Chưa kiểm chứng** = chưa có test/số đo.
Viết tắt bằng chứng: vitest `core/ host/ mod/ stor/` = `packages/{core,host,modules,storage}/test/`, `srv/` = `apps/server/test/`, `web/` = `apps/web/test/`; `X.spec` = Playwright mocked, `X-real.spec` = Playwright server thật (`apps/web/e2e/`). Các báo cáo `ux-reviews/{actions,environments,ports,settings}.md` nhắc `actions/environments/ports/settings.spec.ts` **không tồn tại** trong checkout → không dùng làm bằng chứng.

| ID | Tóm tắt | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|---|
| FR-001 | CRUD/lưu trữ project, xóa record giữ file | **Đã kiểm chứng** | `mod/projects/service.test`, `srv/projects/routes.test`, `projects.spec` (real: SC-001/002 xóa record, file còn) |
| FR-002 | Phát hiện/nhập project, chọn gợi ý, không ghi đè | **Đã kiểm chứng** | `core/projects/detect.test`, `mod/projects/detector.test`, `projects.spec` (import, trùng, xung đột) |
| FR-003 | Tìm/lọc/sắp xếp/nhóm/yêu thích/ghim | **Một phần** | `web/projects/project-view.test`, `projects.spec` (mocked). Project đủ; **module không có favorite/pin** (`ProjectModuleSchema` chỉ name/path/kind/defaultPort) |
| FR-004 | Cấu hình action đầy đủ trường | **Một phần** | `srv/executions/routes.test`, `web/actions/action-form.test`, `executions.spec`. Có: tên, lệnh+args, cwd, profile env + override, port, timeout, retry, chế độ chạy (theo lần chạy). **Thiếu**: prerequisite, follow-up, điều kiện kết quả, đích output, cờ xác nhận — cột có ở `0002-projects.sql` và backup nhưng không có trong contracts/service/UI |
| FR-005 | Chạy đồng thời/tuần tự, hàng đợi, giới hạn | **Đã kiểm chứng** | `core/executions/scheduler.test`, `mod/executions/service.test`, `executions-real.spec`. Giới hạn chỉ chỉnh bằng `DWP_MAX_CONCURRENT_EXECUTIONS` (không có UI) |
| FR-006 | 8 trạng thái, chặn chuyển không hợp lệ | **Đã kiểm chứng** | `core/executions/state-machine.test`, `web/executions/execution-state.test`, `executions.spec` (đủ nhãn) |
| FR-007 | stdout/stderr tách, exit, thời lượng, live+lịch sử | **Đã kiểm chứng** | `mod/executions/{log-store,execution-runner}.test`, `host/process/runner.test`, `executions-real.spec`. Nợ: live output qua WebSocket thật chưa e2e (mocked chạy polling; `srv/realtime/*` chỉ test hub); log tải về trộn hai kênh |
| FR-008 | Hủy/timeout/retry/rerun, dừng cả cây | **Đã kiểm chứng** | `host/process/terminator.test`, `mod/executions/{execution-runner,service}.test`, `executions-real.spec`, `workspaces-workflows-real.spec` (kill cây) |
| FR-009 | Terminal PTY thật, tab, split, kết nối lại | **Đã kiểm chứng** | *(cập nhật sau US3, không chạy lại)* `host/terminal/pty.test`, `mod/terminals/service.test`, `srv/terminals/routes.test`, `terminals.spec` (mocked), `terminals-real.spec` (PTY thật: nhập/xuất, resize, Ctrl+C, REPL, nhiều phiên/split, reload không mất/trùng dòng). Chỉ Ubuntu; Windows ConPTY chưa kiểm |
| FR-010 | Tìm/lọc/tạm dừng/copy/tải/ANSI output | **Một phần** | Terminal **đã có** tìm kiếm (ANSI + tiếng Việt), tạm dừng, copy, tải log (`terminals.spec`, `terminals-real.spec`). Output execution: lọc kênh, tạm dừng auto-scroll, tải log (`executions.spec`, `web/executions/output-model.test`) nhưng **không có** tìm kiếm văn bản, copy, ANSI trong `OutputViewer` |
| FR-011 | Xem process, cây cha/con, tài nguyên, orphan/lost | **Đã kiểm chứng** | `host/process/inspector.test`, `mod/processes/service.test`, `srv/processes/routes.test`, `processes-ports-real.spec`. Chỉ Linux (Windows trả 501) |
| FR-012 | Không kill unmanaged nếu chưa xác nhận | **Đã kiểm chứng** | `mod/processes/service.test`, `host/process/terminator.test`, `processes-ports-real.spec` |
| FR-013 | Xem/kiểm tra cổng, cảnh báo xung đột, gợi ý | **Đã kiểm chứng** | `host/ports/inspector.test`, `mod/ports/service.test`, `processes-ports(-real).spec`. Chỉ Linux |
| FR-014 | Git đọc/ghi, thao tác hủy diệt cần xác nhận | **Đã kiểm chứng** | `host/git/cli.test`, `mod/git/safety.test` (38), `srv/git/routes.test`, `environments-git(-real).spec` |
| FR-015 | Profile env, kế thừa, env file, override | **Một phần** | `core/environments/resolver.test`, `mod/environments/service.test`, `srv/environments/routes.test`. UI chưa sửa biến project/action, chưa có env file và layer workspace (chỉ API) |
| FR-016 | Secret che trong view/snapshot/log/history | **Đã kiểm chứng** | `mod/environments/execution-environment.test`, `srv/environments/routes.test`, `environments-git-real.spec`. Phạm vi: biến gắn cờ secret + mẫu tên; override action/member không có cờ |
| FR-017 | Workspace, phụ thuộc, readiness, start/stop thứ tự | **Một phần** | `core/workspaces/dependency-graph.test`, `mod/workspaces/service.test`, `srv/workspaces/routes.test`, `workspaces-workflows(-real).spec`. Readiness chỉ theo trạng thái execution; **chưa có health/port check** |
| FR-018 | Workflow tuần tự/song song, điều kiện, retry | **Đã kiểm chứng** | `core/workflows/engine.test`, `mod/workflows/service.test`, `srv/workflows/routes.test`, `workspaces-workflows-real.spec` |
| FR-019 | Workflow chỉ chạy local, không target từ xa | **Đã kiểm chứng** | `core/workflows/engine.test`, `workspaces-workflows-real.spec` (target từ xa bị từ chối) |
| FR-020 | Dashboard tổng quan, lỗi gần đây, cảnh báo | **Đã kiểm chứng** | `srv/analytics/routes.test`, `mod/monitoring/service.test`, `web/overview/overview-model.test`, `monitoring-files-backup(-real).spec` |
| FR-021 | Duyệt/sửa file, bản sao phục hồi, editor ngoài | **Đã kiểm chứng** | `host/files/guard.test` (34), `mod/files/{service,editor}.test`, `srv/files/routes.test`, `monitoring-files-backup(-real).spec` |
| FR-022 | Thông báo in-app, desktop opt-in | **Đã kiểm chứng** | `mod/notifications/*.test`, `web/notifications/browser-notify.test`, `monitoring-files-backup-real.spec` (denied). Desktop mới kiểm bằng stub `Notification` |
| FR-023 | Profile ứng dụng và profile terminal | **Đã kiểm chứng** | Profile ứng dụng + editor + báo công cụ thiếu: `mod/profiles/service.test`, `srv/profiles/routes.test`. Profile terminal (CRUD, mặc định, env secret bị từ chối) + shell thiếu không thay thế: `srv/terminals/routes.test`, `terminals.spec` (profiles, unavailable shells), `terminals-real.spec` (missing shell). Lưu ý snapshot backup chưa gồm profile terminal (xem FR-024) |
| FR-024 | Export/import cấu hình | **Đã kiểm chứng** | `mod/backup/{restore,runtime}.test`, `srv/backup/routes.test`, `monitoring-files-backup-real.spec`. Snapshot 14 bảng (project…workflow, profile, editor); không có profile terminal, không có lịch sử chạy |
| FR-025 | Backup/restore xác nhận, rollback khi lỗi | **Đã kiểm chứng** | `mod/backup/restore.test`, `stor/backups/repository.test`, `srv/backup/routes.test`, `monitoring-files-backup-real.spec` |
| FR-026 | Export mặc định không secret | **Một phần** | `srv/backup/routes.test`, `mod/backup/restore.test`: secret gắn cờ bị loại 100%. **`env_overrides_json` của action/member vẫn xuất nguyên văn** (không cờ; UI chỉ cảnh báo) |
| FR-027 | Trạng thái loading/empty/error/offline/unavailable | **Một phần** | Có trong spec mocked của mọi màn đã làm (`executions`, `projects`, `processes-ports`, `environments-git`, `workspaces-workflows`, `monitoring-files-backup`) và **Terminals** (`terminals.spec`: loading/error, lost, shell/PTY unavailable, giới hạn phiên). Chưa rà riêng trạng thái các màn Phase 9 (`repos`, `git-advanced`, `list-views`, `bottom-panel`) |
| NFR-001 | Ứng dụng local, một người dùng | **Đã kiểm chứng** | `srv/security/local-session.test`; `config.ts` cố định bind `127.0.0.1` (không có test bind riêng) |
| NFR-002 | Phiên local, từ chối Origin/Host lạ | **Đã kiểm chứng** | `srv/security/local-session.test`, "requires the local session" ở `srv/{environments,git}/routes.test`. `/ws` dùng chung hook `onRequest` nhưng **chưa có test handshake WebSocket** |
| NFR-003 | File trong root cho phép, chặn traversal/symlink | **Đã kiểm chứng** | `host/files/guard.test`, `mod/files/service.test`, `monitoring-files-backup-real.spec`. Chỉ Linux (symlink/`mkfifo` POSIX) |
| NFR-004 | ≥10k dòng/s, giữ tới 1 triệu dòng | **Một phần** | `mod/performance/output.test`: ingest 145–225k dòng/s, backlog 1 ms, 1M dòng 6–7 s, đọc p95 44–76 ms; runtime 8 MiB×16 ≈ 1,08M dòng (đạt) nhưng **`LogStore` mặc định 5×1 MiB ≈ 42k dòng (không đạt)**. UI với 200k dòng: `apps/web/e2e/performance.spec.ts` (đã commit, đo ở mục T067: render ≤2000 dòng đạt; độ trễ lọc p95 sát ngưỡng 1 s, 2/3 lần đạt) |
| NFR-005 | Hỗ trợ Windows và Ubuntu | **Một phần** | Ubuntu: vitest + Playwright (gồm PTY thật). Windows: CI chưa chạy; host process/ports là Linux-only (501); nhiều test Linux-only chưa có guard (`docs/13`); **PTY ConPTY chưa kiểm**; git repo dùng đường dẫn/cấm đường dẫn kiểu Linux |
| NFR-006 | Dùng được từ 768 px, tối ưu ≥1024 | **Một phần** | Ma trận 1280/1024/768 (tràn ngang + axe) trong spec từng màn (`foundation`, `projects`, `executions`, `processes-ports`, `environments-git`, `workspaces-workflows`, `monitoring-files-backup`). T068 chưa đóng (`phase-acceptance.md` mới là bản nháp chuẩn bị); Terminals + Phase 9 đã có ma trận trong `terminals.spec`/`repos.spec`/`git-advanced.spec`/`list-views.spec`/`bottom-panel.spec` |
| NFR-007 | Contrast, bàn phím, focus, không chỉ dùng màu | **Một phần** | axe 0 critical/serious trên ma trận trên; trạng thái có nhãn chữ. Chưa thử screen reader thật; T068 chưa đóng; phím thoát terminal có (Ctrl+Shift+M, Esc-Esc, nút) nhưng backlog UX-7 N8/N9 mở |
| NFR-008 | Đóng/làm mới trình duyệt không giết process | **Đã kiểm chứng** | *(đồng bộ với mục T067)* `apps/web/e2e/performance.spec.ts` (đã commit; 14 lần reload, process vẫn `running`, cùng pid), `mod/performance/output.test`. Ngoài yêu cầu: backend restart làm process cũ thành **orphan, không re-adopt** |
| NFR-009 | Nói rõ khi không khôi phục/gửi được | **Đã kiểm chứng** | Live/output/thông báo: `unavailable`/`last-known`, log bị cắt, `denied`/unsupported (`web/notifications/*`, `monitoring-files-backup.spec`). Terminal: phiên `lost`/`exited`, output bị cắt (`truncated`), phím gõ lúc mất kết nối không gửi lại (`terminals.spec`, `terminals-real.spec`) |
| SC-001 | Import→chạy thành công <60 s, ≤8 thao tác | **Đã kiểm chứng** | `projects.spec` (real): 5 thao tác, <60 s |
| SC-002 | Build/Run/Stop ≤1 thao tác từ listing, ≤3 từ màn khác | **Một phần** | Listing: `projects.spec` (quick actions, Stop real). "≤3 từ màn khác" chưa có test khẳng định |
| SC-003 | Workspace 5 service một lần bấm, trạng thái ≤1 s | **Đã kiểm chứng** | `workspaces-workflows-real.spec` (5 trạng thái ≤1 s), `mod/workspaces/service.test`. Đo **877–918 ms** trên máy tải — sát ngưỡng 1000 ms |
| SC-004 | Từ alert tới dòng lỗi đầu ≤2 thao tác, 5 s | **Đã kiểm chứng** | `monitoring-files-backup-real.spec` (1 thao tác, <5 s), `srv/analytics/routes.test`, `mod/notifications/first-error.test` |
| SC-005 | Giải quyết xung đột cổng ≤2 thao tác | **Đã kiểm chứng** | `processes-ports-real.spec` (đổi cổng 2 thao tác), `processes-ports.spec` |
| SC-006 | Stage+commit ≤4 thao tác, không mất thay đổi âm thầm | **Đã kiểm chứng** | `environments-git-real.spec` (4 thao tác, discard token cũ), `mod/git/safety.test` |
| SC-007 | Tìm/copy/tải 1M dòng, 95% tìm ≤1 s | **Một phần** | Chỉ lớp server: đọc/lọc p95 44–76 ms, tải 132 MiB 355–696 ms (`mod/performance/output.test`). UI **không có tìm kiếm văn bản/copy**; chưa đo ở UI |
| SC-008 | Reload thấy process đang chạy ≤2 s | **Đã kiểm chứng** | *(đồng bộ với mục T067)* `performance.spec.ts` trên bundle production: trung vị 746–911 ms, p95 ≤1370 ms; server ≈100 ms (`mod/performance/output.test`). Biên/không đạt trên Vite dev nên chỉ tính bản production |
| SC-009 | Backup khôi phục đủ, export mặc định 0 secret | **Một phần** | Restore chính xác + rollback: `mod/backup/restore.test`, `monitoring-files-backup-real.spec`; 0 secret gắn cờ: `srv/backup/routes.test`. Chưa đạt 100% với override env không cờ (xem FR-026) |
| SC-010 | ≥80% người thử hoàn thành 5 hành trình | **Chưa kiểm chứng** | T071 chưa hoàn tất (cần 3–5 người dùng thật): đã có kế hoạch `docs/ux-reviews/usability-test-plan.md` và file kết quả trống `usability-results.md` — **chưa có dữ liệu** |
| SC-011 | Mọi màn ≥4/5, axe sạch, 768/1024/1280 | **Một phần** | Báo cáo UX gate US1–US7 (PASS, ≥4/5, axe 0 critical/serious); gate Terminals (PASS, 4/4/4/4/4/4/4/5) và Phase 9 (PASS có điều kiện) đã có; T068 chưa đóng (cần lượt `ui-ux-owner` cuối); backlog UX-7 mở |

**Tổng kết (47 mục: 27 FR + 9 NFR + 11 SC), bản gốc 2026-11-28:** Đã kiểm chứng 26 (FR 18, NFR 3, SC 5) · Một phần 19 (FR 8, NFR 6, SC 5) · Chưa làm 1 (FR-009) · Chưa kiểm chứng 1 (SC-010).
**Điều chỉnh sau US3 và đồng bộ T067 (không chạy lại test):** FR-009, FR-023, NFR-009 (nhờ US3) và NFR-008, SC-008 (nhờ `performance.spec.ts` đã commit + số đo T067) lên **Đã kiểm chứng**; FR-010/FR-027/NFR-005 giữ **Một phần** (đã sửa ghi chú). Tổng mới: **Đã kiểm chứng 31** (FR 20, NFR 5, SC 6) · **Một phần 15** (FR 7, NFR 4, SC 4) · **Chưa làm 0** · **Chưa kiểm chứng 1** (SC-010). T070 **chưa đóng**: cần lượt chạy đầy đủ cuối (Ubuntu) + Windows. Bảng truy vết theo màn hình ở `docs/ux-reviews/phase-acceptance.md` (nháp).

**Việc còn lại ưu tiên cao**
- ~~US3 (T032–T037)~~ đã xong (mục US3 bên dưới). Phase 9 (T072–T080) đã xong.
- ~~Chạy `performance.spec.ts`~~ đã chạy/commit ở T067; còn lại: độ trễ UI NFR-004 sát ngưỡng (lọc p95 2/3 lần đạt).
- Re-adopt process của backend cũ thành execution (ngoài yêu cầu NFR-008 nhưng cải thiện SC-008 khi backend restart).
- Thêm tìm kiếm văn bản/copy/ANSI cho `OutputViewer` và đo ở UI (FR-010, SC-007); nâng mặc định retention `LogStore` hoặc cho cấu hình bằng env (NFR-004).
- Secret trong env override action/member: thêm cờ secret hoặc loại khỏi export mặc định (FR-016/026, SC-009).
- Đẩy CI chạy thật trên Ubuntu + Windows; thêm guard `process.platform` cho test Linux-only (NFR-005).
- T068: hoàn thiện `phase-acceptance.md` sau lượt e2e đầy đủ cuối + duyệt `ui-ux-owner` cuối. T071: chạy phiên kiểm thử với người thật theo `usability-test-plan.md` (SC-010).
- FR-004: bổ sung prerequisite/follow-up/điều kiện kết quả/đích output/cờ xác nhận ở contracts+service+UI (hoặc sửa spec).
- Readiness bằng health/port check (FR-017); favorite/pin module (FR-003); UI env project/action/env file (FR-015).
- Test handshake WebSocket (xác thực `/ws`, NFR-002) và e2e live output qua WS thật (FR-007); theo dõi biên SC-003.

## Hiệu năng đo được (T067) — hoàn tất đo; 1 khoảng trống UI + 1 ngưỡng biên (2026-11-28)
Máy: Intel i3-7020U (2 nhân/4 luồng), 11 GiB RAM, Node 22.22.1, Ubuntu; đo khi CPU rảnh ≥85% (load 1 phút 2–3: VS Code + dev server chạy nền). Web đo bằng Chrome ổn định. Test: `packages/modules/test/performance/output.test.ts` (`DWP_SKIP_PERF=1` bỏ qua) và `apps/web/e2e/performance.spec.ts`; cả hai in dòng `[T067] ...` và ghi ra file khi đặt `DWP_PERF_REPORT=<file>`. Ngưỡng là của spec, không hạ.
Chạy: `npx vitest run --project packages packages/modules/test/performance` (nên chạy riêng: chạy song song với 23 file khác làm lag event loop tăng ~3×); e2e: `npm run build -w @dwp/web` rồi `DWP_E2E_PREVIEW=1 PLAYWRIGHT_CHANNEL=chrome npm run test:e2e -- apps/web/e2e/performance.spec.ts` (`DWP_E2E_PREVIEW=1` phục vụ bundle production bằng `vite preview`; không đặt thì dùng Vite dev, chỉ kiểm cấu trúc, không kiểm ngưỡng thời gian).

**Backend / LogStore (vitest, tiến trình thật)**
| Hạng mục | Trước tối ưu | Sau | Ngưỡng | Kết luận |
|---|---|---|---|---|
| Ingest tiến trình thật 3 × 300k dòng (gồm flush), trung vị | 168k dòng/s | 267k dòng/s (248–269k), lag event loop ≤ 9 ms | ≥ 10.000/s | **đạt** |
| Mỗi dòng một entry, 10k dòng/s × 6 s: backlog ghi đĩa sau dòng cuối | 3278 ms | 1 ms | ≤ 1000 ms | **đạt** |
| Ingest 1M dòng, mỗi dòng một entry (gồm flush) | 159 s (6,3k/s) | 6,2 s (162k/s) | ≥ 10.000/s | **đạt** |
| Đọc/lọc phân trang trên 1M dòng (60 truy vấn: đầu, giữa, lọc stderr, đuôi) | p95 1705 ms | p50 28 / p95 43 / max 61 ms; lag 24 ms | p95 ≤ 1 s (SC-007) | **đạt** |
| Tải log thô `readRaw` 132 MiB / đọc cả 1M entry / stream `iterate` | — | 321 ms (lag 116) / 1,95 s (lag 121) / 2,4 s (lag 158, RSS +203 MiB) | lag ≤ 250 ms (≤ 750 ms cho đọc cả log) | **đạt** |
| SC-008 phía server: backend thứ hai trên cùng DB, process cũ | — | 105 ms, process sống, liệt kê `orphan`, output đọc được | ≤ 2000 ms | **đạt về thời gian; không re-adopt** (xem giới hạn) |

**Trình duyệt (Playwright, server thật, bundle production)**
| Hạng mục | Đo được | Ngưỡng | Kết luận |
|---|---|---|---|
| SC-008/NFR-008: reload trang chi tiết execution đang chạy → UI hiện lại "Đang chạy" (7 lần/lần chạy) | trung vị 746–911 ms, p95 1255–1370 ms (3 lần chạy; lần nhiễu nhất 1216/1496) | ≤ 2000 ms | **đạt** |
| Như trên, trang `/executions` (hàng đợi/đang chạy) | trung vị 659–728 ms, p95 1151–1162 ms | ≤ 2000 ms | **đạt** |
| Process/execution sau 14 lần reload | vẫn `running`, `kill(pid,0)` sống, cùng pid | không bị dừng | **đạt** |
| Cùng phép đo trên Vite **dev** (module không bundle) | trung vị 1980–2004 ms, p95 2086–2338 ms (trang chi tiết); list 1715–1991 / 2018–2548 | ≤ 2000 ms | **biên/không đạt trên dev** — vì vậy ngưỡng chỉ kiểm trên bundle production |
| 200.000 dòng (~10k dòng/s, 20 s): số dòng render | tối đa 2000 (= giới hạn), cuối 2000 | ≤ 2000 | **đạt** |
| Độ trễ tương tác khi output đang tới (đổi kênh lọc / cuộn), p95 | lọc p50 129–248 ms, p95 903 / 914 / 1266 ms; cuộn p95 336–414 ms; long task lớn nhất 742 / 763 / 1152 ms | ≤ 1 s | **biên mỏng: 2/3 lần đạt**, 1/3 lần vượt (1266 ms) |
| Cùng phép đo ở ~15k dòng/s (bó 25 dòng, bản thử trước) | lọc p95 0,85–1,9 s, long task tới 1,65 s | ≤ 1 s | **không ổn định/không đạt** (3/4 lần) |
| Tải log 200k dòng: `GET /executions/:id/log` (11,5 MiB, đủ 200.000 dòng, đúng thứ tự mỗi kênh) | 348–543 ms; `/health` song song tối đa 179–313 ms | backend không treo (≤ 1 s) | **đạt** |
| Nút "Tải log đầy đủ" trên UI | tải đúng tên `execution-<id>.log`, 12,09 MB | — | **đạt** |

**Đã sửa để đạt (backend):** `LogStore` gộp các lần ghi (trước: một `appendFile` cho mỗi entry), `read()` bỏ qua file/dòng ≤ `afterSeq` không parse JSON và dừng sớm khi đủ `limit`, thêm `iterate()`; `GET /executions/:id/log` stream (không dựng 1M object trong RAM).
**Retention:** `LogStore` mặc định vẫn 1 MiB × 5 (~42k dòng, **không** đạt NFR-004 một triệu dòng — test `default-retention` ghi nhận); runtime (`createProjectsRuntime`) dùng 8 MiB × 16 ≈ 1,08 triệu dòng/execution, tối đa 128 MiB (ghi đè bằng `logMaxBytesPerFile`/`logMaxFiles`; chưa có biến môi trường).
**Khoảng trống / rủi ro còn lại:**
1. **Chưa có tìm kiếm văn bản trong OutputViewer** (chỉ lọc kênh + tải log) nên SC-007 "95% tìm kiếm ≤ 1 s" chỉ được đo ở lớp server (đọc/lọc phân trang trên 1M dòng) và bằng độ trễ lọc kênh trên UI; copy/tìm trong UI chưa có. Việc thêm tìm kiếm client-side (trên cửa sổ ≤ 2000 dòng) + nút "Tải log đầy đủ" chưa làm.
2. **Độ trễ UI khi output ~10k dòng/s sát ngưỡng 1 s** (long task ~0,75–1,15 s): mỗi lô WebSocket (≤50 ms) làm React dựng lại tối đa 2000 hàng. Đề xuất (chưa làm): gộp cập nhật UI theo ~250 ms hoặc ảo hóa danh sách. Test e2e giữ ngưỡng thật nên có thể đỏ lẻ tẻ khi máy tải.
3. "Dòng" trong UI là entry (chunk stdout/stderr), không phải dòng văn bản: giới hạn render 2000 áp cho entry; tiến trình ghi hàng loạt (pipe gộp nhiều dòng/chunk) cho ít entry hơn nhiều.
4. SC-008 thật sự khi **backend restart** chưa đạt nghĩa "vẫn thấy đang chạy": backend mới đóng execution dở dang thành `failed`/`INTERRUPTED`; process cũ sống và hiện là `orphan` (không re-adopt thành execution). SC-008 theo nghĩa refresh trình duyệt (backend sống) **đạt** trên bundle production.
5. Phần web đo bằng Chrome trên máy 2 nhân; trên bundle production. Số đo trên Vite dev chậm hơn rõ rệt (xem bảng).

## Kiểm cuối trên Ubuntu (2026-11-28, T070 phần Ubuntu)

- `typecheck` 0 lỗi; `eslint`, `prettier` sạch; `vitest` 1850 test: 1849 đạt, 1 test PTY (`pty.test.ts`, UTF-8/ANSI qua ranh giới chunk) flaky khi máy bận, chạy riêng 21/21 đạt.
- Playwright đầy đủ (config chuẩn, `workers: 1`): 397/406 ở lượt đầu. 9 lỗi: 1 test cũ dùng ô chọn project của màn Git trước Repositories mới (đã sửa), 4 selector/timing (đã làm bền), 1 lỗi UI thật (top-bar tràn 2px ở 390px — đã sửa CSS), phần còn lại chạy riêng đạt (tải máy). Sau đó C2 (nút nhanh ở thẻ Nhỏ) cũng đã sửa. Chưa chạy lại TOÀN BỘ bộ e2e sau các sửa này; chỉ các test bị ảnh hưởng.
- **Windows: chưa kiểm** (CI `windows-latest` chưa từng chạy; ConPTY, taskkill, symlink/mkfifo, Processes/Ports 501 chưa xác minh). Một số test Linux-only chưa có guard `process.platform` — xem `docs/13-ci-and-platform-notes.md`.
- T071 (SC-010) cần ≥3 lập trình viên thật: kế hoạch ở `docs/ux-reviews/usability-test-plan.md`, kết quả trống.
- Điều kiện còn mở của T068: C1 chụp lại ảnh bằng chứng (`UX_EVIDENCE_DIR`), C3 (mã DS WP-F ghi trong tài liệu cũ nhưng không có trong checkout).

## Phase 10 — Thiết kế lại bố cục (LR-*): LR-0 + LR-1 xong (2026-11-28); kế hoạch ở `docs/design/10-layout-redesign.md`, i18n ở `11-i18n-audit.md`
- **Nguyên nhân gốc đã sửa**: gốc layout chỉ có `min-height:100vh` nên tài liệu cuộn, Bảng dưới bị đẩy xuống cuối trang. Nay shell cao đúng `100dvh` (`global.css`, `shell.css`), thân trang `#main-content` là vùng cuộn dọc duy nhất, Bảng dưới luôn nằm trong cửa sổ.
- **Đo trước/sau** (1280×720, 13 route, mock `LayoutApi`; `docs/design/assets/layout-redesign/baseline.json` → `after-lr1.json`): `scrollHeight` tài liệu trước tới **1893px** (Projects, Bảng dưới mở; Bảng dưới trôi tới y=1869, ngoài cửa sổ), sau **720 = innerHeight ở cả 26 trạng thái**, Bảng dưới đáy y=696. Vùng thân trang: 620px (đóng) / 340px (Bảng dưới mở, mặc định 280px) — Bảng dưới theo tỉ lệ để ≥ 400px là việc của LR-2. Host Terminal vẫn 323px (clamp cũ, LR-6).
- **Thành phần mới** (`apps/web/src/design-system/layout/`, có trong `/_ds` + `component-specs.ts`): `Page`/`PageBar`(36px)/`Tray`, `Panel`, `TabStrip`, `MasterDetail` (antd `Splitter`), `useContainerSize`, `useWindowedList` (tự viết), `usePageKind`, `useTrayState`/`useSplitRatio` (`dwp.layout.v1`). Token vai trò + scrollbar trong `theme.ts`. `kind: flow|workbench` khai báo ở bảng route (`shell/navigation.tsx`, hiện cả 13 route là `flow`; màn có pane tự cuộn đổi bằng `usePageKind('workbench')` ở LR-5/LR-6). Topbar không lặp tiêu đề; mô tả trang thành nút "Mô tả trang". `dwp-project-panel`/`dwp-exec-panel` về một định nghĩa (`layout.css`); `RepoTabs` chạy trên `TabStrip` (chế độ `wrap`).
- **Test**: `e2e/layout-shell.spec.ts` (AC-1/AC-2: 13 route × 390/768/1024/1280 × Bảng dưới đóng/mở, không cuộn tài liệu, Bảng dưới trong cửa sổ, không có hai vùng cuộn dọc lồng nhau) 30/30; `layout-measure.spec.ts` (chỉ chạy khi có `LAYOUT_MEASURE=<tên>`); unit `test/design-system/{page-model,layout-components,layout-tokens}.test.ts(x)`. Chạy lại tập con foundation, projects, bottom-panel, terminals, list-views, repos (mocked): đạt, trừ `repos.spec.ts › branches: rename…` — **lỗi có sẵn trước LR-1** (nút đổi tên kẹt trạng thái loading; xác nhận trên commit LR-0), chưa sửa.
- **Việc kế tiếp**: LR-I0 (i18n) ∥ LR-2 (Bảng dưới theo tỉ lệ, tối đa hóa, PAGE_MIN) → LR-3 (Focus/Fullscreen) → LR-4*/5*/6 → LR-I1 → LR-7. Rủi ro LR-1: thân trang không còn gồm PageBar (cột nội dung nhỏ hơn 36px so với `#main-content` cũ; test `bottom-panel › short viewport` đã chỉnh theo `.dwp-page`); `container-type:inline-size` trên `.dwp-page` (các màn mới phải dùng `@container dwp-page`); Terminals/Repositories/Files còn khai báo `flow` nên chưa lấp đầy chiều cao.

## Phase 9 — Phản hồi dùng thử vòng 1 (T072–T080) hoàn tất; UX gate nhóm A PASS có điều kiện (đã sửa), nhóm B FAIL lần 1 → sửa → PASS có điều kiện (2026-11-28)
Nguồn: góp ý người dùng sau khi chạy thử demo. Quyết định đã chốt: "clone project" gồm clone repo từ remote **và** nhân bản record cấu hình; xác thực remote dùng cấu hình sẵn của máy (ssh-agent, credential helper), portal không lưu mật khẩu/token, git không tương tác. Báo cáo: `docs/ux-reviews/phase9.md`.
- **A (giao diện):** T072 bảng dưới nối dữ liệu thật (Output, Executions, Tasks, Terminals) + status bar dùng `/health` và realtime; T074 khung `ListView` dùng chung (lưới/danh sách/chi tiết, 4 cỡ, phân trang, tìm kiếm, bộ lọc, lưu tùy chọn theo màn); T073 Projects sửa metadata, quản lý module, **nhân bản record** (API `POST /projects/:id/duplicate`: project + module + action sang thư mục khác) và "Clone từ remote".
- **B1 (Repos độc lập, T075–T077):** registry repo không phụ thuộc project (migration `0011-git-repos`, `ReposService`; đăng ký cả thư mục chưa phải git, `git init`); **clone job nền không tương tác** (202 + poll, hủy dọn thư mục dở), xác thực dùng cấu hình máy; **URL an toàn** (`https`, `ssh://`, scp-like, `file://`, đường dẫn cục bộ; từ chối `http`/`git`/`ext::`/credential trong URL/tham số bắt đầu `-`) và **đường dẫn cấm** (`/`, home, thư mục hệ thống, `~/.ssh`…); remote/branch/tag; **fetch/pull/push bắt buộc chọn remote + branch** (không `--all`/pull trần). Hợp đồng: `docs/20-repos-git-contract.md`.
- **B2 (Git nâng cao, T078):** đồ thị commit/lane, chi tiết commit, so sánh, merge, cherry-pick, revert, rebase, **rebase -i** không tương tác (todo từ UI qua `GIT_SEQUENCE_EDITOR` + file todo do portal cấp), stash, reflog, blame (API), xung đột 3 phía (ours/theirs/sửa tay; tiếp tục/bỏ qua/hủy), `repoState` (không để repo kẹt mà UI không biết); thao tác hủy diệt qua describe → token. Hợp đồng: `docs/21-git-advanced-contract.md`.
- **B3 (UI, T079):** đồ thị SVG tự vẽ (không thêm thư viện), màn thao tác nâng cao + giải quyết xung đột; lớp `git-consequences.ts` dịch hậu quả hủy diệt của server sang tiếng Việt (đóng nợ "hậu quả Git tiếng Anh" của US5).
- **Kiểm chứng:** vitest; e2e mocked bottom-panel 22, list-views 16+ (ma trận 96 tổ hợp Projects), repos 25, git-advanced 30 + ma trận; **e2e server thật 18 test git thật với remote bare cục bộ** (`repos-git-real.spec.ts` 14 + `projects-clone-real.spec.ts` 4: init/clone/sync/tag/branch/remote/đồ thị/merge xung đột/cherry-pick/revert/stash/reflog/rebase -i/token stale + ListView trên server thật + sửa metadata/module/nhân bản record). Lỗi sản phẩm do e2e thật phát hiện, đã sửa: Projects trống thiếu nút Clone.
- **Còn nợ / rủi ro:** backlog UX-7 nhóm A (N5 cỡ small chưa thật dày, N6 toolbar Projects cao ở 390, N7 resize handle 7px, N8 panel lưu `open` bật Drawer mobile, N10 vặt) và nhóm B (N7 hint prune/kèm tag, N9 mất nháp khi đổi tab, liệt kê tối đa 20 commit); hex làn đồ thị cứng ngoài token; đồ thị/reflog chưa ảo hóa; rebase -i chưa kéo-thả; chưa có UI blame; token Git đổi đích báo "invalid" thay vì "stale" (an toàn, lời nhắn kém chính xác); **tiến độ clone chỉ poll REST**, job clone trong bộ nhớ (mất khi restart); `http://`/`git://` bị từ chối; danh sách đường dẫn cấm cứng; **AUTH_FAILED thật chưa kiểm** (không có sshd); chưa kiểm Windows và screen reader thật.

## US3 — Terminals (T032–T037) hoàn tất; UX gate PASS có điều kiện → PASS sau sửa B1/N1/N2/N3/N7 (2026-11-28)
- **Host:** `@lydell/node-pty@1.1.0` **nạp lười** (dynamic import khi mở phiên đầu; không nạp được → 503 `TERMINAL_PTY_UNAVAILABLE`), phát hiện shell (không thay thế âm thầm), cwd phải nằm trong project sau `realpath` (symlink/`..` bị chặn), scrollback giới hạn ≤1 MiB/≤10 000 dòng (cũ nhất bỏ trước, cờ `truncated`), output đánh **seq** theo chunk, đóng phiên **kill cả cây tiến trình** (kể cả job nền).
- **Modules/storage:** `TerminalsService` (tối đa 16 phiên chạy, `DWP_MAX_TERMINAL_SESSIONS`; phiên đã thoát giữ scrollback trong bộ nhớ; backend restart → phiên `running` thành `lost`, không giả vờ khôi phục); migration `0010-terminals` (`terminal_profiles`, `terminal_sessions` chỉ metadata); env profile chứa tên giống secret bị từ chối (422).
- **API/realtime:** `docs/19-terminals-contract.md`. WS topic `terminal:<id>`: `subscribe` = nhận **toàn bộ** scrollback còn giữ, `resume {afterSeq}` khi kết nối lại (không mất/trùng dòng), `terminal_input`/`terminal_resize`, rate-limit token bucket theo socket (400 burst/200 msg/s; input 1 Mi ký tự/s; 50 lần bị bỏ liên tiếp → đóng 1008), tối đa 32 terminal/socket, client chậm (>8 MiB) bị đóng 1013; xác thực cả bước upgrade `/ws`.
- **Web:** `/terminals` với xterm.js 6 + addon fit/search **lazy** (chỉ nạp ở route Terminals; có test bundle), tab đặt tên, split, tìm kiếm/tạm dừng/copy/tải log, profiles, trạng thái `lost`/`exited`/shell không khả dụng; thoát focus bằng Ctrl+Shift+M, Esc-Esc hoặc nút "Rời terminal". Bảng dưới của shell dùng cùng `TerminalPane` (T072).
- **Kiểm chứng:** vitest host 32 + modules 21 + server 26 + web (terminal-stream 24, terminal-model 21, terminal-theme 1); Playwright mocked 28 + **PTY thật 10** (`terminals-real.spec.ts`). e2e thật phát hiện một lỗi UI thật (tab phiên nhảy về phiên cũ khi list refetch) — đã sửa. Báo cáo: `docs/ux-reviews/terminals.md`. Chi tiết xác minh PTY: `specs/001-developer-workspace-portal/research.md` §6.
- **Còn nợ:** **Windows ConPTY chưa kiểm** (chỉ Ubuntu; prebuild native chưa chạy trên CI); replay scrollback **không khôi phục alt-screen** (vim/less sau reload); **PTY không sống sót khi backend restart** → phiên `lost`; backlog UX-7 (`terminals.md`: N4 SR mode khó thấy, N5 spec `/_ds`, N6 màu xterm hex cứng, N8 phím đặc biệt, N9 dọn phiên lost/chấm trạng thái tab/phím tắt toàn cục/vùng bấm 24px); chưa kiểm screen reader thật; Ctrl+Shift+M có thể xung đột phím tắt trình duyệt, Esc-Esc không dùng được trong vim.

## US7 — Giám sát, Files, Backup, Profiles (T058–T065) hoàn tất; UX gate PASS sau khi sửa B1/B2 (2026-11-28)
- **Monitoring/Notifications**: events/notifications (migration `0008`, không FK, dedupe theo execution/run, preference theo project), `MonitoringService` (dashboard, metrics `/proc`/`os`, retention; nguồn không đọc được → `unavailable`/`last-known`, không bịa số), `firstErrorLocation` (SC-004), giao trình duyệt opt-in trung thực (`denied` → chỉ in-app).
- **Files/Editor**: `FileSystemGuard` (allowed roots, realpath, chặn `..`/symlink thoát root/fifo, TOCTOU, ghi nguyên tử + etag, bản sao phục hồi), `.git` chỉ đọc, quyền mở file ngoài project MỘT LẦN (không `addRoot` vĩnh viễn — nợ cũ đã xử lý), `ExternalEditorLauncher` không shell, không thay editor âm thầm.
- **Backup/Profiles**: snapshot `dwp-config-snapshot` v1 (checksum; export mặc định KHÔNG secret, includeSecrets cần confirm + audit), restore bằng token xem trước một lần, thay thế trong một transaction + `pre-restore-*.json`, rollback hoàn toàn khi lỗi, chặn khi có execution đang chạy; migration `0009` (app_profiles một active, external_editors).
- **API/Web**: `docs/18-monitoring-files-backup-contract.md`; Dashboard `/`, chuông + `/notifications`, `/files`, `/settings/*`.
- Kiểm chứng: vitest; Playwright mocked 42 + server thật 12 (`monitoring-files-backup-real.spec.ts`). Báo cáo: `docs/ux-reviews/monitoring-files-backup.md`. Playwright config chuẩn đặt `workers: 1` vì các spec dùng chung một API/DB (spec restore thay cấu hình toàn cục).
- **Còn nợ:** backlog UX-7; export vẫn kèm giá trị env override không có cờ secret (UI cảnh báo); dashboard quét /proc mỗi lần gọi; bảng cấu hình mới phải thêm vào `BACKUP_TABLES`; chuỗi tiếng Anh từ server hiện nguyên văn ở vài chỗ.

## US6 — Workspaces & Workflows (T052–T057) hoàn tất; UX gate PASS có điều kiện đã đáp ứng (2026-11-28)
- **Core**: `workspaces/dependency-graph` (acyclic, lớp topo, start/stop order, `blockedBy`), `workflows/engine` thuần tất định (điều kiện success/failure/always/expression không eval, retry, timeout, hủy lan truyền, output passing `${nodes.<id>.output}` không qua shell, từ chối target từ xa).
- **Storage/modules**: migrations `0006-workspaces`, `0007-workflows` (run giữ lại khi xóa định nghĩa); `WorkspacesService` (start không block, dependency "sẵn sàng" khi `running` giữ ≥`settleMs` hoặc `succeeded` theo cấu hình member, partial failure → `blocked`, stop ngược, start lặp idempotent), `WorkflowsService` (node action qua `ExecutionService`, node script qua runner riêng không shell, cwd trong project). `ExecutionService.startAction` nhận `workspaceId` cho env layer workspace.
- **API/Web**: `docs/17-workspaces-workflows-contract.md`; `/workspaces(/:id)`, `/workflows`, `/workflow-runs/:id`; realtime `workspace:<id>`/`workflow-run:<id>` + polling dự phòng. Giới hạn đồng thời mặc định server nâng lên **16** (`DWP_MAX_CONCURRENT_EXECUTIONS`) để workspace 5 service không tự xếp hàng (SC-003).
- Kiểm chứng: vitest; Playwright mocked 29 + server thật 9. Báo cáo: `docs/ux-reviews/workspaces-workflows.md`.
- **Còn nợ:** SC-003 đo 877–918 ms trên máy tải (sát ngưỡng 1000 ms); run workspace chỉ trong bộ nhớ (50 gần nhất; `/status` suy ra từ execution nên vẫn đúng sau restart); thời gian "sẵn sàng" chỉ theo trạng thái execution (chưa health/port check); backlog UX-7.

## US4 — Processes & Ports (T038–T044) hoàn tất; UX gate PASS (2026-11-28)
- **Host** (Linux, đọc `/proc`): `LinuxProcessInspector` (identity pid/ppid/startTicks, cây, chống pid reuse), `ProcessTerminator` (kiểm lại identity trước từng tín hiệu; không bao giờ kill pid ≤2, backend, hay tổ tiên của backend), `LinuxPortInspector` (LISTEN từ `/proc/net/tcp{,6}` + map inode→pid, `isAvailable` bằng bind thử). Windows: `UnsupportedPlatformError` (route trả 501).
- **Modules/storage**: `ProcessesService` (managed/orphan/lost/unmanaged; dừng unmanaged chỉ khi `acknowledged:true`; không tự kill orphan), `PortsService` (check, suggest ≤3 cổng, preflight không dừng chủ cổng, binding), migration `0004` (`port_bindings`, `managed_processes`), `actions.port` được expose.
- **API/Web**: `docs/15-processes-ports-contract.md`; `/processes`, `/ports`, hộp thoại preflight (SC-005: ≤2 thao tác). Dừng unmanaged cần checkbox xác nhận hậu quả + `expectedStartTicks`.
- Kiểm chứng: vitest host/modules/server; Playwright mocked 31 test + server thật 4 test (`processes-ports-real.spec.ts`: managed listener, preflight cổng bị chiếm + đổi cổng, dừng unmanaged thật, protected không có nút dừng). Báo cáo: `docs/ux-reviews/processes-ports.md`.
- **Còn nợ:** backlog UX-7 (processes-ports.md); `startTicks` null mất lớp chống pid reuse (backend nên từ chối); quét /proc dùng IO đồng bộ (~50–200 ms); chỉ Linux.

## US5 — Environments & Git (T045–T051) hoàn tất; UX gate PASS sau khi sửa B1 (2026-11-28)
- **Environments**: resolver lõi theo precedence `host < project < profile (cha→con) < workspace < env file < action < override khi chạy` (docs/01 mục 4), chặn chu trình/khóa trùng/biến required thiếu (không in giá trị); secret mã hóa AES-256-GCM (`<dataDir>/secret.key` 0600, AAD = `profileId:key`), đọc mặc định masked, `revealSecret` ghi audit (không lưu giá trị); export mặc định không secret; snapshot env của execution tạo lúc xếp hàng và bất biến; migration `0005`.
- **Git** (CLI, không shell, env sạch, che credential trong URL): đọc status/log/diff/branches/remotes; thao tác ghi an toàn vs hủy diệt (discard, reset --hard, clean, force push, delete branch --force, amend, rebase, checkout force) — hủy diệt bắt buộc describe → token một lần gắn fingerprint repo (stale/expired/used → 412 kèm mô tả mới); path không thoát repo; project phải là root repo.
- **API/Web**: `docs/16-environments-git-contract.md`; `/environments`, `/repositories` (SC-006: stage→commit 4 thao tác); chọn env profile trong form action.
- **Sửa trong gate:** B1 rò secret (tắt cờ Secret làm lưu plaintext) — chặn ở server + UI. Báo cáo: `docs/ux-reviews/environments-git.md`.
- Kiểm chứng: vitest; Playwright mocked 27 + server thật 5 (`environments-git-real.spec.ts`: layering, secret không rò, required thiếu, git commit SC-006, discard với token stale).
- **Còn nợ:** backlog UX-7; hậu quả Git do server trả tiếng Anh; banner commit tiếng Anh; mọi biến phạm vi project/action chưa có UI sửa; workspace layer env chưa có luồng gọi UI.

## US2 — Executions (T023–T031) hoàn tất; UX gate PASS (2026-11-28)
- **Core** (`packages/core/src/executions`): state machine 8 trạng thái, command builder (executable+args, shell chỉ khi tường minh, che secret trong snapshot), scheduler (giới hạn đồng thời, tuần tự theo group, chặn start trùng, retry giữ lịch sử attempt, planRerun). **Host/modules**: `NodeProcessDriver` tách stdout/stderr, `ExecutionRunner` (timeout → `timed_out`, hủy cả cây tiến trình, batch output), `LogStore` (JSONL xoay vòng tối đa 5×1 MiB/execution, đọc `afterSeq`), `ExecutionService` (tích hợp scheduler+runner+log+lịch sử, retry, rerun, recover khi restart: execution dở dang → `failed`/`INTERRUPTED`).
- **Storage**: migration `0003-executions.sql` (lịch sử bền, không FK tới project/action nên giữ khi xóa), `ExecutionsRepository`; action có `timeoutMs`, `maxAttempts` (lưu `retry_json`).
- **API/realtime**: `docs/14-executions-contract.md` (CRUD action, run/list/queue/detail/output/log/cancel/rerun; WS `execution:<id>`, `executions`). **Web**: `/executions`, `/executions/:id`, cấu hình Actions trong project detail, `OutputViewer` (kênh có nhãn chữ, giới hạn 2000 dòng, bù `afterSeq`), client WebSocket có resume.
- Kiểm chứng: vitest 217+ pass; Playwright (Chrome Ubuntu) mocked + server thật (hai kênh output, đồng thời, tuần tự, hủy, rerun). Báo cáo: `docs/ux-reviews/executions.md`.
- **Còn nợ:** backlog UX-7 (executions.md); chưa có test live-output qua WS thật (e2e mocked chạy đường polling); log tải về trộn stdout/stderr; Windows chưa kiểm; test runner nhạy tải máy cao (đã nới timeout).

## Foundation — T001–T013 hoàn tất; UX gate PASS
- Workspace npm/TypeScript, contracts, SQLite migration runner, host boundaries, Fastify localhost security/session, realtime hub và React/Ant Design 6 shell đã được tạo.
- `npm test`: 3 file / 9 test pass. `npm run typecheck`, `npm run lint`, `npm run build`: pass. Build cảnh báo initial JS chunk `822.77 kB` minified (`262.09 kB` gzip); gallery lazy chunk `30.11 kB` (`10.46 kB` gzip).
- `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`: 6/6 pass trên production preview Ubuntu/Chrome với `VITE_DS=1`. Dark/light × 1280/1024/768/390 không tràn ngang; axe WCAG 2.0 A/AA, 2.1 A/AA, 2.2 AA: **0 violations** cho 8 trạng thái shell, gallery và confirmation dialog. Cold-load FCP trung vị 564 ms (5 context mới).
- 6 ảnh shell và 1 ảnh gallery được lưu tại `docs/ux-reviews/assets/t013/`; review/evidence và rubric score nằm trong `docs/ux-reviews/t013-foundation.md`. `ui-ux-owner` re-review: **PASS**, cả 8 tiêu chí ≥4/5; T013 đã được đánh dấu hoàn tất. Bundle ban đầu vẫn là debt cần theo dõi.
- `node:sqlite` hiện phát `ExperimentalWarning` trên Node `22.22.1`; đây là trạng thái runtime đã biết.

## US1 — Projects (T014–T022) hoàn tất; UX gate PASS (2026-11-27)
- Backend T014–T018 (detect/import/CRUD/modules/actions/run/stop, execution trong bộ nhớ) + web T019–T021: màn `/projects` (bảng ≥769px, thẻ ≤768px; tìm/lọc/sắp xếp/nhóm client-side tối đa 200 project; yêu thích/ghim/lưu trữ; Build/Run/Stop một chạm), `/projects/import` (phát hiện chỉ đọc, không tick sẵn, duplicate/conflict/unknown có lối đi, tạo thủ công không action), `/projects/:id` (modules, actions, output, Stop, xóa record có xác nhận và bị chặn khi đang chạy).
- `GET /projects` trả thêm `actions:[{id,category,name}]`. API client tự `POST /session` đúng một lần khi gặp 401 rồi thử lại một lần.
- Kiểm chứng: typecheck/eslint/prettier sạch; vitest 47/47; Playwright (Chrome Ubuntu) 26 test gồm hành trình thật SC-001 (5 thao tác) và ma trận axe/overflow. Chi tiết: `docs/ux-reviews/projects.md`.
- **Playwright config** giờ chạy API+Vite cô lập (cổng 7806/5186, data dir tạm `DWP_E2E_DATA_DIR`); dùng `DWP_PORT`/`DWP_WEB_PORT` để đổi. Chrome ghi 1 dòng console cho 401 bootstrap — test lọc dòng này.
- **Còn nợ:** backlog UX-7 trong `projects.md`; polling execution tải cả output mỗi giây (xử lý ở US2); execution mất khi backend restart; chưa kiểm Windows; initial bundle vẫn lớn (màn Projects đã lazy).

## Cách chạy trên Ubuntu
- `npm install` — cài workspaces; yêu cầu Node.js `>=22`.
- `npm run dev` — khởi động API tại `127.0.0.1:7800` và Vite tại `127.0.0.1:5180`. Mở `http://127.0.0.1:5180/`; gallery `/_ds` chỉ có trong dev hoặc khi `VITE_DS=1`.
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- E2E trên Ubuntu có Chrome hệ thống: `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`. Nếu không có Chrome, cài browser Playwright bằng `npx playwright install chromium` và chạy `npm run test:e2e`.

## Được ghi nhận trong báo cáo lịch sử (không xác minh được trong workspace hiện tại)
| Vùng | Nội dung | Test |
|---|---|---|
| `packages/contracts` | errors, ws, system, projects, events, env-profiles, actions, detect, fs, terminal/ui-profiles, external-editors, execution, host | — |
| `packages/core` | env resolver (8 tầng), command builder, execution FSM + scheduler, dep graph, port, workflow engine, detect | 263 |
| `packages/storage` | node:sqlite, migration 0001 (toàn schema), settings/projects/modules/actions/events/env/terminal/ui/editors repo, mã hóa secret AES-GCM | ~150 |
| `packages/host` | runner (tee/adopt), terminator (kill cả cây), inspector, ports, PTY, shells, FileSystemGuard, launcher; win32 + linux (chưa chạy thật) | 92 |
| `apps/server` | Fastify, auth token/cookie, Host/Origin, WS hub (seq/resume), health/settings, projects/actions/detect/import/fs-browse, env-profiles, terminal-profiles, ui-profiles, external-editors | ~400 |
| `apps/web` | design system antd 6 (theme, StatusTag, SecretField, ConfirmDialog, CommandPalette, ProjectCard, TerminalPane…), shell, `/_ds`, prototype Overview/Projects/Terminals (MOCK), api client (REST/WS/reconnect/resume), Playwright 93 + axe 0 vi phạm | 232 + 93 e2e |

Docs: `docs/01…10`, `docs/design/*`, `docs/ux-reviews/uxl-prototypes.md` (UX gate prototype: PASS có điều kiện), `docs/09-wave1-brief.md`, `docs/10-phase2-brief.md` (quy tắc & hợp đồng cho agent).

## WP-F + UX gate Wave 2b (ui-ux-owner) — gate **PASS có điều kiện**, chi tiết `docs/ux-reviews/wave2b-gate.md`
- **DS/shell đã sửa:** Tooltip đủ contrast (cặp màu `palette.tooltip*`, `--dwp-tooltip-*`) · breadcrumb **chỉ ở header** (`shell/breadcrumbs.ts` `useBreadcrumb`, tên project/action thật; `PageHeader` bỏ prop `breadcrumb`) · `AppearanceSyncProvider` ở `App.tsx` (theme/density đồng bộ UI profile toàn app) · ConfirmDialog gắn `aria-describedby` thủ công (rc-dialog bỏ aria-* của Modal) · **`GuardedButton`** (khóa nhưng focus được, lý do ở tooltip + `aria-describedby`) cho Build/Run/Stop · ProjectCard: Ghim/Lưu trữ trong menu, `BranchChip dirty=undefined`, ≤768px gom nút split · palette `#project` + Overview dùng `useProjectList` (xóa `_mock/projects.ts`, `useProjectActions.ts`; phần còn lại MOCK có nhãn) · cheat sheet có nhóm Project Detail/Action Config/Environments · toast xuống góc dưới phải, toast kết quả “thụ động” (`pointer-events:none`) · `SecretField.defaultRevealed` (đã bỏ hack ở `SecretVarCell`) · `keyChord.ts` (chuỗi `g`+chữ không còn kích hoạt phím `f/p/a/e` của card).
- **Cách chạy e2e thật (không đụng agent khác):** server `DWP_PORT=7806 DWP_DATA_DIR=<tmp> DWP_DEV_UI_PORTS=5186 npx tsx apps/server/src/main.ts`; web `DWP_API_PORT=7806 DWP_WEB_PORT=5186 npx vite --port 5186 --strictPort` (cwd `apps/web`); `DWP_WEB_PORT=5186 npx playwright test -c apps/web/playwright.config.ts --workers=1`. Mỗi test cần `?token=dev-token` (`fixtures.open` đã thêm). Spec dùng chung DB: dọn project cũ trước khi chạy `settings`/`projects` (script mẫu: xóa mọi project qua `DELETE /projects/:id?confirm=true`).
- **Test mới:** `apps/web/e2e/shell-debt.spec.ts` (WP-F, 20 luồng + ma trận ảnh/axe 3 viewport × 2 theme), `test/{overview,breadcrumbs,appearance-provider,toast}.test.*`; `fixtures.ts` có `seedProjects/removeProjects`, `prepare({uiProfile:'real'})`.
- **⚠ Đối chiếu 2026-11-28 (T068):** các mục DS/shell nêu ở trên — `SecretField`, `ConfirmDialog`, `GuardedButton`, `keyChord.ts`, `shell/breadcrumbs.ts`, `shell-debt.spec.ts` và test đi kèm, phím tắt Env (Ctrl+S/Ctrl+Shift+V/Ctrl+E/Del) — **không có trong checkout** và chưa từng được commit (`git log --all` rỗng). Coi đây là mô tả của một phiên làm việc cũ đã mất, KHÔNG phải bằng chứng. Màn hình hiện dùng antd trực tiếp (Popconfirm/Modal) kèm các hộp thoại xác nhận riêng ở từng màn. **Quyết định của chủ dự án (2026-11-28): chấp nhận cách làm hiện tại** (antd trực tiếp, không khôi phục các thành phần trên). Điểm "Nhất quán DS = 5" của `wave2b-gate.md` không dùng được.
- **Còn nợ (không chặn):** Env bỏ `KeyHint Ctrl+N` (Chrome giữ) · tab Actions: bỏ qua phím `e/Del` khi `isChordPending()` + dùng `GuardedButton` · breadcrumb Env hiện “Chi tiết” (cần tên profile) · `test/settings/fake-server.tsx` hết đúng kiểu sau khi contracts `AppSettings` thêm `alerts/metrics*` · header workspace/chuông/status bar vẫn MOCK (đã gắn nhãn) · palette `#` tối đa 100 project · chưa thử screen reader thật.

## Quyết định then chốt
Node/TS modular monolith · Fastify+ws · node:sqlite · @lydell/node-pty · React+Vite+Ant Design 6 · npm workspaces · Git qua CLI · log ra file · process sống sau backend restart (re-adopt). Agent `ui-ux-owner` (`.claude/agents/`) sở hữu design system + UX gate (rubric `docs/08`).

## Việc tiếp theo (cập nhật 2026-11-28)
1. Chạy lượt e2e đầy đủ cuối (Ubuntu) → chốt T068 (`phase-acceptance.md` + duyệt `ui-ux-owner` cuối) và T070 (cộng Windows CI).
2. T071: tổ chức phiên kiểm thử người dùng theo `docs/ux-reviews/usability-test-plan.md`, điền `usability-results.md` (SC-010).
3. Xử lý các mục "Việc còn lại ưu tiên cao" ở bảng T070 và backlog UX-7 (terminals.md, phase9.md).

## Việc tiếp theo (lịch sử, đã hoàn thành — giữ để tham khảo)
0. **US2 (T023+):** engine thực thi, lịch sử, output realtime.
1. **Wave 2b (web Phase 2):** Project Explorer/Detail, Action Config, Environment Manager, Settings (terminal/UI profile, editors) nối API thật; `ui-ux-owner` làm blueprint + gate.
2. **Phase 3:** engine thực thi + terminal thật (ProcessRunner → FSM → scheduler → WS output; PTY session).
3. Đồng bộ theme/density với server (`AppSettings`); thêm mã `FORBIDDEN_ORIGIN`; hub cần "retire topic".

## Việc phải xử lý trước/trong Phase 3 (nợ kỹ thuật & rủi ro)
- **Windows + cmd:** process qua `.cmd`/`useShell` buộc không detached (mất output nếu detached) → chết theo backend; `.exe` trực tiếp detached sống sót. Cần quyết định per-action (mặc định không detached, bật khi cần sống sau restart).
- `taskkill /T` không `/F` bị từ chối với process console → "graceful" chỉ thật trên Linux. PowerShell khởi động chậm (3–15s) → gọi `inspector.warmUp()` lúc khởi động.
- Lưu `ProcessIdentity` (startTime+cmdHash) + offset log vào `runtime/processes.json` để `adopt()` sau restart.
- **ReDoS** chưa chặn cho regex điều kiện (core). Quote cmd `%VAR%` vẫn bị mở rộng.
- **Allowlist FileSystemGuard:** mở editor ngoài project với `confirm` gọi `host.files.addRoot` vĩnh viễn → thêm cơ chế "cho phép một lần" trước khi làm API `/files/*` (Phase 6).
- Env của terminal profile và `envOverrides` của action lưu plaintext → secret phải để trong env profile.
- Tiếng Việt từ lệnh nội bộ cmd thành `?` (ANSI code page); child UTF-8 thì đúng.
- **Chưa kiểm chứng:** nhánh Linux/darwin (host, storage 0600, server shutdown) — cần CI ubuntu + WSL có Node; WebGL xterm, IME/paste lớn, screen reader thật.
- Dọn tay: 2 thư mục tạm `%TEMP%\dwp-storage-QrFdlO`, `%TEMP%\dwp-storage-s6o3QA` (chứa secret.key test).
- UX-7: bộ phím terminal, tablist có ✕, bảng giá trị ẩn cho Sparkline, virtualize list view, chunk design-system ~550KB.

## Lưu ý
- 7 skill ở `~/.agents/skills` chưa link vào `~/.claude/skills` (archify, investigate-first, lean-build, migration, safe-refactor, surgical-patch, verify-and-stop) → đọc trực tiếp SKILL.md khi cần.
- `.specify/`, `.claude/skills/speckit-*` do `specify init` sinh; `.claude/agents/ui-ux-owner.md` do tôi tạo.
