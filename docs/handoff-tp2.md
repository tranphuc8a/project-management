# Bàn giao TP-2 (FB-C7): Chạy trong Terminal tương tác — giao diện

Nhánh `feat/terminal-pty-dag-p1`. Thiết kế: `docs/design/14-project-terminal-output.md` §2.3, §5.4, §6 Pha 2. Backend ở `docs/handoff-tp1.md`. Không thêm dependency, không đổi server/contract.

## Đã làm

- **api**: `FeatureName` thêm `'executions.tty'`; `runActionInTerminal(actionId, request?)` (= `runAction` + `tty:true`). Rerun của execution `tty` tự giữ `tty` (server), nên "Chạy lại trong Terminal" chỉ dành cho execution pipe (chạy lại **action** với `tty:true`).
- **Tùy chọn Run** (`ActionsPanel.tsx`): checkbox "Chạy trong Terminal" (mặc định tắt) chỉ hiện khi `/health` có `executions.tty`; `runRequestFor(mode, tty)`; lỗi 409 `TTY_UNAVAILABLE` hiện thông điệp riêng. Gợi ý "thử nghiệm" khi trình duyệt chạy trên Windows (`isWindowsClient`, portal cục bộ nên cùng máy).
- **Chi tiết execution** (`ExecutionDetailScreen`): nút "Chạy lại trong Terminal" (execution pipe đã kết thúc, có cờ); mọi nơi dùng `OutputViewer` (trang chi tiết, ProjectDetail, bảng dưới `OutputTab`) truyền `interactive={execution}`.
- **`OutputViewer`/`ExecutionTerminal`** với `interactive.tty`:
  - công tắc **"Cho phép nhập"** mặc định TẮT, tự tắt khi đổi execution / execution kết thúc; xterm `disableStdin` đúng theo công tắc (tắt thì xterm không phát `onData`, kể cả trả lời truy vấn);
  - thanh phím gửi `TtyInputBar`: Ctrl+C `\x03`, Ctrl+D, Ctrl+L, Ctrl+Z, Enter `\r`, Tab, Esc, mũi tên; chỉ bật khi cho phép nhập; nút "Rời terminal";
  - gửi qua `useTtyInput` → `InputQueue` (cắt đoạn + rate limit, như terminal; mất kết nối thì bỏ hàng đợi và báo, không phát lại) → WS `execution_input {topic:'execution:<id>',data}`; `execution_resize` gửi sau mỗi lần fit và gửi lại khi socket (re)connect/execution chuyển `running` (hoãn 1 tick để topic kịp `subscribe`);
  - dán có xuống dòng hoặc >1 KiB: chặn ở `paste` của textarea xterm, hỏi xác nhận (Modal, có xem trước), đồng ý mới `terminal.paste()`;
  - phím: khi nhập bật, Tab/Esc thuộc về chương trình; lối thoát **Esc Esc** (600 ms) / **Ctrl+Shift+M** / nút "Rời terminal" → focus về công tắc; khi nhập tắt giữ hành vi cũ (Tab/Esc nhả focus); Ctrl+Shift+C/S/F/Enter giữ nguyên;
  - hiển thị PTY: `convertEol=false`, không ẩn con trỏ; Text mode ẩn bộ lọc kênh stdout/stderr (`hideChannel`) + ghi chú "chỉ stdout / TUI không đọc được ở Text";
  - banner (`role=status`): pipe không tương tác (khi đang chạy, ở Terminal), đã kết thúc, mất khi backend khởi động lại (`failed`+`signal INTERRUPTED`), Windows thử nghiệm.
- **i18n**: `locales/{vi,en}/tty.ts` (tiền tố `tty.*`) + một dòng đăng ký mỗi ngôn ngữ; `check:i18n` = 0.
- **File mới**: `tty-model.ts` (phím, dán, banner — thuần), `useTtyInput.ts`, `TtyInputBar.tsx`. CSS `.dwp-tty-*` ở `executions.css`.
- **Test**: vitest `test/executions/tty-model.test.ts`, `test/actions/run-in-terminal.test.ts`, mở rộng `test/executions/output-viewer.test.tsx` (fake xterm thêm `onData/paste`, mock realtime client); e2e mock `e2e/executions-tty.spec.ts` (WS giả ghi lại frame), e2e thật `e2e/executions-tty-real.spec.ts` (Linux: `sh`, gõ lệnh, thấy kết quả, Ctrl+C, Dừng). `e2e/support.ts`: `MockExecution.tty?` + run handler nhận `tty` (thêm tối thiểu).

## Cách kiểm

```
npx vitest run apps/web/test/executions/tty-model.test.ts apps/web/test/executions/output-viewer.test.tsx apps/web/test/actions/run-in-terminal.test.ts
npx tsc --noEmit -p apps/web/tsconfig.json
node scripts/check-i18n.mjs
DWP_PORT=7870 DWP_WEB_PORT=5270 npx playwright test -c apps/web/playwright.config.ts executions-tty --workers 1
```

## Kết quả kiểm

- vitest (3 file ở trên + `test/panels/bottom-panel.test.tsx`): xanh. `tsc --noEmit -p apps/web/tsconfig.json`, eslint `--max-warnings 0`, prettier, `check:i18n` (0): xanh.
- Playwright (cổng 7870/5270, 1 worker): `executions-tty.spec.ts` 14/14 (gồm axe dark+light × 4 viewport 1280/1024/768/390, không tràn ngang); `executions-tty-real.spec.ts` 1/1 (Linux: `sh` thật, `hello-42`, Ctrl+C, `after-2`, Dừng). Một lần dark đỏ do xterm chưa vẽ khi ngoài màn hình → đã thêm `scrollIntoViewIfNeeded`, chạy lại xanh.
- Chưa chạy: toàn bộ vitest/e2e cũ (máy tải); các spec e2e hiện có chỉ bị ảnh hưởng ở `OutputViewer` (thêm prop tùy chọn) — fake xterm của `output-viewer.test.tsx` đã thêm `onData`.

## Còn nợ / lưu ý

- **Windows/ConPTY chưa kiểm tay**: chỉ có banner "thử nghiệm". Checklist tay: chạy `cmd`/`powershell` trong Terminal, gõ, Ctrl+C, đổi cỡ cửa sổ, Dừng.
- Frame lỗi WS (`NOT_RUNNING`, `NOT_INTERACTIVE`, `RATE_LIMITED`…) **chưa hiển thị**: `RealtimeClient` chỉ chuyển frame `error` cho topic "raw"; topic `execution:*` không phải raw. UI chặn phía client theo trạng thái (`running`+`tty`), nên các mã này hiếm; muốn hiện thì thêm `onError` cho mọi topic trong `api/realtime.ts` (ngoài phạm vi gói này).
- `isWindowsClient` dựa vào User-Agent trình duyệt (giả định portal cục bộ); server có thể báo thẳng cờ nền tảng ở `/health` nếu cần chính xác.
- Chưa có cheat sheet phím mới ở bảng `?` (Esc Esc / Ctrl+Shift+M cho terminal tương tác) và chưa cập nhật `docs/design/12-glossary.md`, `docs/05-uiux-spec.md`, `docs/ux-reviews/execution-output.md` (cổng UX `ui-ux-owner` chưa chạy).
- Không sửa `docs/STATUS.md`, `specs/**/tasks.md`.
