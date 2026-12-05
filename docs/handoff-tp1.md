# Bàn giao TP-1 (FB-C5 + FB-C6): Chạy trong Terminal tương tác — backend

Nhánh `feat/terminal-pty-dag-p1`. Thiết kế: `docs/design/14-project-terminal-output.md` §2.3, §6 Pha 2. Chỉ backend; **UI (FB-C7) chưa làm**. Không thêm dependency.

## Đã làm

- **Contract** (`packages/contracts`): `RunActionRequest.tty?`, `ExecutionDto.tty?` (server luôn gửi; thiếu = false), hằng `EXECUTION_TTY_FEATURE='executions.tty'`, `EXECUTION_MAX_INPUT_CHARS`, `ExecutionTopicSchema`, WS client→server `execution_input` / `execution_resize`, `ExecutionSocketErrorCodeSchema` (có `NOT_INTERACTIVE`, `NOT_RUNNING`), `ExecutionErrorCode` thêm `TTY_UNAVAILABLE`. Chỉ thêm.
- **Storage**: migration `0013-execution-tty.sql` (`tty INTEGER NOT NULL DEFAULT 0 CHECK IN (0,1)`) + `rollback/0013-down.sql` (chạy tay) + `ExecutionRecord.tty`/`createExecution({tty})`; test up→down→up (`test/migration-0013.test.ts`). Backup chỉ chứa bảng cấu hình, không có `executions` nên không cần đổi (không có snapshot "bản cũ" nào mang cột này).
- **Host** (`packages/host`): `ProcessCommand.tty?`, `ProcessDriver.write?/resize?` (tùy chọn), `ProcessInputError`; `process/pty-runner.ts`: `PtyProcessDriver` (bọc `TerminalDriver`: `useShell` → `/bin/sh -c` / `cmd.exe /d /s /c`, `TERM`/`COLORTERM`, stop = SIGTERM nhóm → ân hạn → SIGKILL + `session.kill()` cả cây, identity cùng cách `NodeProcessDriver`), `CompositeProcessDriver` (chọn theo `command.tty`, thiếu pty driver → từ chối), `ptyLaunchCommand`.
- **Modules**: `ExecutionRunner.write/resize` (chỉ execution `tty` đang chạy), `ExecutionService.sendInput/resizeTerminal` (kiểm `tty`+`running`, ≤64 KiB UTF-8), `startAction({tty})`, rerun/retry giữ `tty`, `ttyEnabled` (tắt → `TtyUnavailableError`), lỗi `ExecutionInputError{code}`; `createProjectsRuntime` ghép `CompositeProcessDriver(Node, Pty)` (PTY driver riêng, không tính vào Terminals), option `ttyEnabled`. Không đăng ký adopt cho tty (thực tế hiện chưa có adopt nào: `recoverOnStartup` → `failed`/`INTERRUPTED`).
- **Server**: `DWP_EXEC_TTY=on|off` (`parseExecTty`, mặc định on Linux / off win32) → `config.execTty`; `GET /health` `features` thêm `executions.tty` khi bật; `POST /actions/:id/run {tty}`; `ExecutionDto.tty`; 409 `TTY_UNAVAILABLE`. Realtime: `rate-limit.ts` (tách `TokenBucket` + hằng số + `InputRateLimiter`, `terminal-socket.ts` dùng lại và vẫn re-export hằng số), `execution-socket.ts` (`ExecutionInputChannel`: đã subscribe → rate limit → service kiểm running/tty; không log/echo nội dung), nối vào `routes.ts`.
- **Docs**: `docs/04-api-contract.md` (dòng Actions + WS client→server), `docs/14-executions-contract.md` (mục "Chạy trong Terminal tương tác").

## API mới (tóm tắt)

`POST /actions/:id/run {tty:true}` · `ExecutionDto.tty` · WS `execution_input {topic:'execution:<id>',data≤64Ki}` / `execution_resize {topic,cols,rows}` (phải `subscribe` trước; lỗi qua frame `error`: `NOT_SUBSCRIBED|EXECUTION_NOT_FOUND|NOT_INTERACTIVE|NOT_RUNNING|RATE_LIMITED|INVALID_INPUT|INVALID_SIZE|EXECUTION_ERROR`; sai schema/quá 64 Ki ký tự → đóng 1008) · `/health` `features: 'executions.tty'` · 409 `TTY_UNAVAILABLE`.

## Cách kiểm

```
npx vitest run packages/storage/test/migration-0013.test.ts packages/storage/test/executions packages/storage/test/migrations.test.ts
npx vitest run packages/host/test/process/pty-runner.test.ts
npx vitest run packages/modules/test/executions
DWP_LOG_LEVEL=silent npx vitest run apps/server/test/realtime apps/server/test/health-flags.test.ts apps/server/test/executions apps/server/test/terminals
npx tsc --noEmit -p <packages/{contracts,host,storage,modules}|apps/{server,web}>/tsconfig.json
```

Test PTY thật chỉ chạy trên Linux (guard `process.platform`). Tay: `DWP_EXEC_TTY=off` → `/health` không có `executions.tty`, run `tty:true` → 409.

## Còn nợ / lưu ý

- **FB-C7 (UI)** chưa làm; `apps/web/src/api/features.ts` `FeatureName` chưa có `'executions.tty'`, `api/executions.ts` chưa gửi `tty`.
- `ExecutionDto.tty`/`ExecutionRecord.tty` để **tùy chọn** trong type (server luôn gửi) để không phá fixture sẵn có (`workspaces/scheduler.test.ts`, web test); siết thành bắt buộc khi sửa các fixture đó.
- **Windows/ConPTY chưa kiểm chứng** (chỉ test đơn vị `ptyLaunchCommand`; chuỗi `cmd.exe /d /s /c "<cmd>"` qua node-pty chưa chạy thật). Mặc định tắt trên win32.
- Thiết kế §1 nói execution pipe re-adopt sau restart, nhưng code hiện chưa adopt (xem `failInterruptedExecutions`); doc contract ghi đúng theo code.
- Cờ bật nhưng `@lydell/node-pty` không nạp được → execution `failed` với thông báo `PTY_UNAVAILABLE` trong log (không chặn khởi động).
- Chưa có e2e Playwright cho gói này (backend thuần; kiểm bằng vitest + server thật qua `injectWS`).
