# 12 — Phase 3/4 Backend Brief (Execution, Terminal, Ports, Git) + việc nền

Áp dụng `docs/09-wave1-brief.md` (quy tắc chung: vitest từ `C:/` HOA, không `npm install`, chỉ sửa vùng sở hữu, test với process/FS/git/DB thật & dọn sạch) và `docs/10-phase2-brief.md` (điểm nối `services.ts`, `routes/index.ts`, đăng ký repo storage, contracts: mỗi file chung chỉ thêm đúng 1 dòng, đọc lại ngay trước khi Edit). Code nền cần đọc: `packages/core` (execution FSM/scheduler, command, env, ports, graph), `packages/host` (types.ts: runner/terminator/inspector/ports/pty/shells), `packages/storage` (migration 0001: `executions`, `execution_attempts`, `events`, `port_bindings`), `apps/server/src` (services.ts, realtime/topic-hub.ts, realtime/ws-route.ts, routes/*), `docs/02-architecture.md` §6–§8, `docs/04-api-contract.md`, `docs/06-risk-register.md`, `docs/STATUS.md` (nợ kỹ thuật Windows).

## Quyết định thiết kế đã chốt
- `ExecutionState` snake_case (`pending|queued|starting|running|succeeded|failed|cancelled|timed_out`) từ `@dwp/contracts`; FSM/scheduler ở `@dwp/core` là nguồn sự thật — không viết lại.
- WS: topic `execution:{id}`, `terminal:{id}`, `system`; chỉ phát qua `TopicHub.publish`. Output theo batch ≤50ms, `seq` tăng dần mỗi topic; resume qua ring + đọc lại từ file log.
- Log output: file `<dataDir>/logs/exec/<id>.log` (không vào SQLite), định dạng dòng có kênh (`o`/`e`) + timestamp, rotate + retention theo `AppSettings.logRetentionDays`.
- Windows: process qua `.cmd`/`useShell` **không detached** (host tự đặt `needsConsole`); `.exe` trực tiếp + `execMode='service'` thì detached + `tee redirect` để sống sau khi backend restart và `adopt()` lại. Ghi `runtime/processes.json` (pid, startTime, cmdHash, executionId, offset log) liên tục và atomically.
- Không bao giờ kill PID ngoài registry trừ khi request có `acknowledgeUnmanaged:true`; mask secret trong output bằng `SecretMasker` của core; snapshot env lưu `***` (core `createEnvSnapshot`).
- Thao tác phá hủy cần `confirm:true`.

## Truy vết
FR-02/03/04 → WP-A, WP-B (Phase 3); FR-05 → WP-C; FR-06 → WP-D (Phase 4); R2/R3/R12 + nợ kỹ thuật → WP-E; UX gate nợ UX-1/Wave 2b → WP-F.
