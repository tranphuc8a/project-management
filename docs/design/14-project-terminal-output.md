# 14 — Output dạng Terminal cho Execution (WP FB-C, feedback vòng 3, mục Project)

Trạng thái: **đề xuất, chờ duyệt** (2026-12-05). Nhánh `feat/portal-feedback-r3`. Chưa có code sản phẩm.
Phạm vi: mọi nơi hiển thị output execution — chi tiết Project (`ProjectDetailScreen` › `ExecutionPanel`), trang `/executions/:id` (`ExecutionDetailScreen`), tab Output của Bảng dưới (`panels/OutputTab`) — cả ba đều dùng chung `OutputViewer` + `useExecutionOutput`, nên làm một lần là phủ cả ba.

Feedback gốc: (1) thêm tùy chọn hiển thị output dạng terminal **có thể tương tác**, song song với dạng text hiện tại; (2) lọc, tìm kiếm, copy, clear màn hình, và mở web/app/swagger của ứng dụng đang chạy trong terminal.

---

## 1. Hiện trạng (đọc từ code, không suy đoán)

| Khía cạnh | Hiện tại | Nguồn |
|---|---|---|
| Cách chạy | `child_process.spawn`, `stdio: ['ignore','pipe','pipe']`. **Không PTY, không stdin** (stdin = `/dev/null`/NUL → chương trình đọc stdin nhận EOF ngay). Linux: `detached` (process group), Windows: `taskkill /T /F`. | `packages/host/src/process/runner.ts` |
| Môi trường | allowlist (`PATH`, `HOME`, `LANG`…); **không có `TERM`/`COLORTERM`** → nhiều tool tắt màu/progress khi không phải TTY. | `modules/executions/environment.ts` |
| Đơn vị output | **chunk** của `data` event, gắn `stream` `stdout\|stderr`, **không phải dòng** (một chunk có thể chứa nhiều dòng hoặc nửa dòng). stdout/stderr là hai pipe riêng nên thứ tự giữa hai luồng chỉ xấp xỉ. | `execution-runner.ts` `record()` |
| Lưu log | `LogStore`: JSONL `{seq,at,stream,text}` ở `<dataDir>/logs/<id>.log`, xoay vòng ≤5 × 1 MiB/execution; `truncated` khi phần cần đọc đã bị xoay mất. Chunk quá 1 file bị cắt `…[truncated]`. Text **giữ nguyên ANSI/`\r`**. | `log-store.ts`, `docs/14-executions-contract.md` |
| Phát trực tiếp | Batch ≤50 ms/100 entry → `execution.output` trên topic WS `execution:<id>` (seq theo execution). | `execution-runner.ts`, `service.ts` |
| Replay | REST `GET /executions/:id/output?afterSeq&stream&limit(≤5000)`; client tự bù gap/reconnect/poll (`useExecutionOutput`). Tải log thô: `GET /executions/:id/log` (`text/plain`, attachment). | `routes/executions.ts`, `useExecutionOutput.ts` |
| Client buffer | `OutputState`: tối đa **5000 entry** trong bộ nhớ (`BUFFER_LIMIT`), render tối đa **2000 hàng** (`RENDER_LIMIT`, không ảo hóa). | `output-model.ts` |
| Viewer hiện tại | Mỗi **entry** = một hàng (nhãn `stdout/stderr` + text, chỉ bỏ `\n` cuối). Lọc kênh `all/stdout/stderr`; nút Tạm dừng/Tiếp tục cuộn; `focusSeq` (nhảy tới dòng lỗi đầu); tải log qua `logUrl`. **Không**: tìm kiếm, lọc theo chữ, copy toàn bộ, clear, wrap, xử lý ANSI (mã escape hiện nguyên chữ), nhận diện URL. | `OutputViewer.tsx` |
| Sống sau restart | Execution dạng pipe được re-adopt sau khi backend khởi động lại; process không còn thì → `failed` + `INTERRUPTED`. | `docs/14`, STATUS |
| Terminal hiện có | PTY thật (`@lydell/node-pty`; Linux forkpty, Windows ConPTY **chưa kiểm chứng**), `PtyTerminalDriver`/`TerminalSession` (`write`, `resize`, `snapshot(afterSeq)`, `kill`), scrollback 1 MiB/10 000 dòng, WS `terminal:<id>` với `terminal_input`/`terminal_resize`, token bucket chống flood, mã lỗi riêng. Phiên **chết theo backend** (`lost`), không re-adopt. | `packages/host/src/terminal`, `docs/19-terminals-contract.md`, `apps/server/src/realtime/terminal-socket.ts` |
| Xterm ở web | Đã có dependency `@xterm/xterm ^6`, `@xterm/addon-fit ^0.11`, `@xterm/addon-search ^0.16`; `TerminalPane` nạp bằng `import()` động (không vào chunk khác), tìm kiếm có decoration, `isFittable` chống đo 0×0. **Chưa có** `addon-web-links`, `addon-serialize`. | `apps/web/package.json`, `design-system/TerminalPane.tsx`, `terminal-fit.ts` |
| Ports | `GET /ports` trả listener TCP + `owner{pid, executionId, projectId, managed}`. Hậu duệ của process execution **kế thừa `executionId` của gốc** (`claim()` trong `processes/service.ts`) → đối chiếu listener ↔ execution theo `owner.executionId` đủ dùng, không cần cây PID ở client. Action có sẵn trường `port` (+ `/ports/bindings`). | `ports/service.ts`, `contracts/ports.ts` |

Hệ quả thiết kế: (a) Text mode cần một **mô hình dòng** (chunk → dòng, bỏ ANSI) trước khi lọc/tìm được; (b) "terminal tương tác" thật **bắt buộc PTY phía server** — render lại log vào xterm không thể nhận phím; (c) hạ tầng PTY, WS input, rate limit, xterm đã có sẵn từ Terminals, nên chi phí chủ yếu là nối vào `ExecutionRunner`.

---

## 2. Phương án cho chế độ "Terminal"

### 2.1 Các phương án

| | A. Chạy action trong PTY | B. Render log vào xterm **chỉ xem** | C. Mở stdin trên pipe (`stdio:'pipe'`) + gửi dòng | D (khuyến nghị) = **B trước, A opt-in sau** |
|---|---|---|---|---|
| Tương tác thật | Có (phím, Ctrl+C, prompt, màu, progress bar, TUI) | Không | Một phần: gửi chuỗi vào stdin, **không echo/readline/mật khẩu/TUI** | B: không; A: có |
| Server/contract | Lớn: `tty` ở run request + `ExecutionDto` + migration, adapter `ProcessDriver` PTY, WS `execution_input/resize` | **Không đổi** | Vừa: đổi stdio, thêm route input | Pha 1 không đổi server; Pha 2 như A |
| Execution cũ | Không áp dụng (chỉ execution mới có `tty`) | Hoạt động với **mọi** execution cũ/mới | Chỉ execution mới | Pha 1 cứu được toàn bộ lịch sử |
| Hành vi chương trình | Đổi: có TTY → màu/progress, đọc stdin chờ phím. stdout+stderr **gộp** một luồng | Giữ nguyên | **Rủi ro hồi quy**: stdin mở thay vì EOF → chương trình đọc stdin có thể treo | Pipe giữ nguyên mặc định, PTY chỉ khi người dùng chọn |
| Sống sau restart backend | **Không** (PTY chết theo backend, như Terminals `lost`) | Có (pipe re-adopt) | Có | Pipe có, PTY không — phải nói rõ trên UI |
| Windows | ConPTY chưa kiểm chứng; ConPTY **vẽ lại màn hình** (không phải dòng byte thô), có thể lặp/ghi đè dòng | Không phụ thuộc | Không | Pha 1 an toàn; Pha 2 đặt sau cờ |
| Bảo mật | stdin = quyền như gõ trong terminal; cần quyền/khóa/giới hạn | Không có kênh nhập | Như A nhưng yếu hơn | Pha 1 không có bề mặt mới |
| Chi phí | ~10–11 ngày | ~4 ngày (cùng lõi dòng/lọc/tìm) | ~5 ngày, giá trị thấp | Pha 1 ~10 ngày, Pha 2 ~9 ngày |

C bị loại: tương tác "giả" (không echo, không readline, không prompt mật khẩu), đổi hành vi mọi execution pipe, mà vẫn không đạt "terminal tương tác".

### 2.2 Khuyến nghị: D = hai pha

**Pha 1 — "Terminal view" (chỉ xem + đầy đủ công cụ).** Chế độ Terminal = xterm.js render **chính log hiện có** (cùng `OutputState`, cùng nguồn WS/REST), `convertEol` bật (vì pipe không có `onlcr`), stderr tô đỏ nhạt. Có ngay: màu ANSI đúng, tìm (SearchAddon), copy, clear, lọc (render lại từ dòng đã lọc), liên kết. **Không đổi server/contract.** Phím gõ bị tắt; vùng nhập hiển thị gợi ý "execution này chạy dạng pipe (không có TTY) nên không nhận phím — chạy lại ở chế độ Terminal để tương tác".

**Pha 2 — "Chạy trong Terminal tương tác" (opt-in theo lần chạy).** Thêm tùy chọn `tty` khi Run/Rerun: process chạy trong PTY, cùng một xterm nhận phím qua WS. Giữ nguyên đường replay/seq/LogStore (chunk PTY ghi vào log như `stdout`), nên Terminal view của Pha 1 là **cùng một component** — Pha 2 chỉ bật thêm input/resize.

Lý do: Pha 1 giá trị cao, rủi ro thấp, giúp cả lịch sử; Pha 2 tách riêng vì đụng host/contract/migration/Windows và cần UX gate + xác nhận của người dùng (mục 7).

### 2.3 Thiết kế Pha 2 (đủ để implement)

**Contract (chỉ thêm, tương thích ngược):**
- `RunActionRequestSchema.tty?: boolean` (mặc định `false`).
- `ExecutionDto.tty: boolean` (client cũ bỏ qua; client mới coi thiếu = `false`). Migration `00NN-execution-tty.sql`: `ALTER TABLE executions ADD COLUMN tty INTEGER NOT NULL DEFAULT 0 CHECK (tty IN (0,1))` (số `NN` chốt khi gộp, tránh đụng các WP khác). `rerun` và các attempt retry **giữ** `tty`.
- `OutputStreamSchema` **giữ nguyên** `stdout|stderr`; PTY ghi tất cả vào `stdout` (PTY không phân biệt). UI ẩn bộ lọc kênh khi `execution.tty` (đếm stderr luôn 0 sẽ gây hiểu nhầm).
- Capability: thêm `'executions.tty'` vào `features` của `GET /health` + `FeatureName` ở `api/features.ts`. Không có cờ → UI ẩn lựa chọn Run-trong-Terminal.
- WS client→server (thêm vào `RealtimeClientMessageSchema`): `execution_input {topic:'execution:<id>', data(1..64 KiB)}` và `execution_resize {topic, cols, rows}` (giới hạn như `TerminalColsSchema/RowsSchema`). Lỗi qua frame `error` hiện có, thêm mã `NOT_INTERACTIVE` (execution không `tty`) và `NOT_RUNNING` (đã kết thúc/queued).

**Host (`packages/host`):**
- `ProcessCommand.tty?: { cols: number; rows: number }`; `ProcessDriver` thêm **tùy chọn** `write?(identity, data)` và `resize?(identity, cols, rows)` (driver pipe không cài → lỗi `NOT_INTERACTIVE`).
- `PtyProcessDriver implements ProcessDriver` bọc `TerminalDriver.open` (tái dùng PTY, `killTree`, scrollback ngắn). Cần: `useShell` → `/bin/sh -c "<cmd>"` (Linux) / `cmd.exe /d /s /c` (Windows), tự ghép giống Node `shell:true`; env = env đã resolve + `TERM=xterm-256color`, `COLORTERM=truecolor` (đã là mặc định của `PtyTerminalDriver`); kích thước mặc định 120×30, client gửi `execution_resize` ngay khi xterm gắn vào; `ManagedProcessIdentity` tạo cùng cách với `NodeProcessDriver` (cùng `commandHash`/`startTicks`).
- `CompositeProcessDriver` chọn theo `command.tty`; `ExecutionRunner` truyền `onOutput(chunk,'stdout')` như cũ → **LogStore, batch, WS, REST, tải log không đổi**.
- `inspect()` vẫn liệt kê process PTY để mục Processes/Ports thấy đúng; **không đăng ký adopt** cho `tty` (PTY không thể nhận lại): backend restart → execution `failed` + `signal: 'INTERRUPTED'` như hiện nay, UI ghi chú "chạy trong Terminal nên không sống sót khi backend khởi động lại".

**Server (`apps/server/src/realtime`):** `execution_input`/`execution_resize` đi qua một guard chung: (1) cookie `dwp_session` + Origin/Host loopback như mọi WS; (2) socket đã `subscribe` đúng topic; (3) execution tồn tại, `state==='running'`, `tty===true`; (4) token bucket **tái dùng** hằng số của `terminal-socket.ts` (tách `TokenBucket` + hằng số ra module dùng chung); (5) nội dung **không bao giờ** vào log backend (chỉ id, kích thước, mã lỗi) — cùng nguyên tắc `docs/19`; (6) không lưu phím vào LogStore (chỉ lưu output của PTY, gồm echo nếu chương trình có echo; mật khẩu không echo thì không lưu).

**Bảo mật stdin — mô hình quyền.** Portal một người dùng, cùng cookie phiên như Terminals (vốn cấp full shell) nên stdin của execution **không mở rộng quyền** so với hiện có; vẫn áp dụng giảm thiểu: chỉ khi `running`+`tty`; khóa nhập mặc định tắt, người dùng bật **"Cho phép nhập"** (tránh gõ nhầm/trình đọc màn hình bị bẫy phím — xem mục 5.4); giới hạn tốc độ/kích thước; Ctrl+C gửi `\x03` (graceful) còn nút **Dừng** hiện có vẫn kill cả cây tiến trình; dán nhiều dòng (>1 dòng hoặc >1 KiB) hỏi xác nhận trước khi gửi (chống dán nhầm lệnh). Không thêm vai trò/quyền mới.

**Text mode với execution `tty`:** log chứa mã điều khiển (`\r`, CSI, đôi khi alternate-screen). Text mode áp bộ làm sạch ở mục 3.1 (bỏ ANSI/OSC, xử lý `\r`); chương trình TUI (vim, top) không đọc được ở Text — banner đề nghị chuyển sang Terminal. Windows/ConPTY: log có thể chứa lệnh vẽ lại màn hình; đánh dấu **thử nghiệm**, mặc định tắt trên `win32` cho tới khi có kiểm chứng (cờ `DWP_EXEC_TTY=on|off`, mặc định Linux `on`, Windows `off`).

---

## 3. Toolbar: lọc, tìm kiếm, copy, clear, cuộn, wrap, tải log

Toolbar mới `OutputToolbar` thay hàng điều khiển hiện nay của `OutputViewer`; giữ nguyên props `toolbarStart/toolbarEnd/compact/logUrl/focusSeq`. Trạng thái truy vấn (`OutputQuery`) ở `OutputViewer`, **dùng chung** cho Text và Terminal.

### 3.1 Mô hình dòng (nền cho lọc/tìm/copy) — `output-lines.ts`
- `toLines(entries): OutputLine[]`, **tăng dần** (chỉ xử lý entry mới, giữ phần dòng dở của từng luồng): `{ id, seq /*entry nơi dòng bắt đầu*/, firstOfEntry, stream, at, raw /*giữ ANSI*/, plain, level }`. Dòng dở ở cuối chunk được nối với chunk kế tiếp **cùng luồng**.
- `plain` = `raw` đã: bỏ CSI/OSC/ESC thừa, `\r\n`→bỏ `\r`, `\r` đơn (progress bar) → giữ đoạn sau `\r` cuối cùng. Hàm thuần, có test; dùng cho hiển thị Text, lọc, tìm, copy, tải phần lọc.
- `level` (heuristic, regex cố định, không do người dùng nhập): `error` (`\b(ERROR|ERR|FATAL|CRITICAL|Exception|Traceback)\b`, `✖`), `warn` (`\bWARN(ING)?\b`), `info`, `debug` (`\b(DEBUG|TRACE)\b`); dòng bắt đầu bằng khoảng trắng/`at `/`...` **kế thừa mức dòng trước** (stack trace). Không khớp → `none`. Chỉ là gợi ý lọc, không thay đổi dữ liệu.
- `focusSeq` giữ nguyên ngữ nghĩa (`locateFocus` vẫn chạy trên entry); dòng `firstOfEntry` của entry đó mang `data-focus`.
- Trần: tối đa 5000 entry như `BUFFER_LIMIT` → tối đa ~vài chục nghìn dòng; Text render 2000 dòng cuối (như `RENDER_LIMIT`, tính theo **dòng**), phần cũ hơn có sẵn "tải log đầy đủ" như hiện nay.

### 3.2 Lọc — `output-filter.ts` (hàm thuần)
`OutputQuery = { streams: 'all'|'stdout'|'stderr'; levels: Set<Level> (rỗng = tất cả); text: string; regex: boolean; caseSensitive: boolean; invert: boolean; clearedAtSeq: number }`.
- Lọc kênh giữ nguyên hành vi hiện tại (ẩn khi `execution.tty`).
- Lọc theo mức: chip `Error · Warn · Info · Debug` (đa chọn).
- Lọc theo chữ: mặc định **chuỗi thường**; công tắc **Regex** (`.*`); `Aa` phân biệt hoa/thường; `Đảo` (loại các dòng khớp). Regex không hợp lệ → thông báo inline, không áp dụng (không ném lỗi). **Chống ReDoS**: độ dài mẫu ≤200, chỉ so khớp ≤4000 ký tự đầu của mỗi dòng, từ chối mẫu có lượng từ lồng nhau (`(a+)+`, `(.*)*`) bằng kiểm tra tĩnh đơn giản, lọc chạy theo lô (≤2000 dòng/khung hình) để không đóng băng UI; không có timeout tuyệt đối cho regex JS nên đây là giảm thiểu, ghi vào rủi ro.
- Debounce 150 ms. Kết quả hiển thị "n/N dòng khớp".
- **Text**: render danh sách dòng đã lọc. **Terminal**: khi có bộ lọc đang bật → xterm `reset()` rồi ghi các dòng đã lọc (`raw`, giữ màu), chuyển sang trạng thái **"đang lọc – chỉ xem"** (banner + tắt nhập, nút "Bỏ lọc"); bỏ lọc → dựng lại từ đầu rồi tiếp tục nhận live. (xterm không ẩn dòng, nên dựng lại là cách duy nhất không thêm thư viện.)

### 3.3 Tìm kiếm (khác lọc: giữ ngữ cảnh, nhảy giữa các kết quả)
- **Terminal**: `@xterm/addon-search` — **đã là dependency**, cùng cấu hình/`terminalSearchColors` như `TerminalPane` (cần `allowProposedApi: true` cho decoration). Next/Prev, `Aa`, regex (addon hỗ trợ), `onDidChangeResults` → "k/n".
- **Text**: tự viết `output-search.ts` trên `plain` của các dòng đang render (cùng cờ `Aa`/regex, cùng giới hạn chống ReDoS): trả `matches[{lineId,start,end}]`; render `<mark>` bằng text node (không `dangerouslySetInnerHTML`), `aria-current` cho kết quả hiện tại, `scrollIntoView({block:'center'})`. Khớp ngoài vùng render 2000 dòng không đếm — hiển thị "chỉ tìm trong phần đang hiển thị".
- Phím: `Ctrl+Shift+S` mở/đóng (đồng bộ chuẩn đã dùng ở Terminals LR-6, không giành `Ctrl+F` của trình duyệt/readline), `Enter`/`Shift+Enter` tiếp/lùi, `F3`/`Shift+F3`, `Esc` đóng và trả focus.

### 3.4 Copy
- **Chọn rồi copy**: Text — chọn tự nhiên (CSS `user-select:text`, nhãn kênh `user-select:none` để copy không dính chữ `stdout`); Terminal — `Ctrl+Shift+C` + nút (không dùng `Ctrl+C`, nó là SIGINT khi tương tác), tùy chọn copy-on-select dùng chung `dwp.terminals.settings.v1`.
- **Copy tất cả**: nút "Sao chép" (menu: *phần đang hiển thị (đã lọc)* / *toàn bộ trong bộ nhớ*) dựa trên `plain` của dòng; Terminal đọc `buffer.active.getLine(i).translateToString(true)` (không cần serialize addon). Ghi rõ: bộ nhớ chứa ≤5000 entry; muốn đủ → "Tải log". Kết quả báo bằng live region `role=status` ("Đã sao chép 1 240 dòng"). Cần tách `copyText` (đang nằm trong `TerminalPane.tsx`) ra `design-system/clipboard.ts`; thay đổi ở `TerminalPane` chỉ là import — nêu trước để tránh xung đột với WP khác.

### 3.5 Clear
- **"Xóa màn hình" = chỉ phía hiển thị** (quyết định rõ): ghi `clearedAtSeq = lastSeq` (lưu `sessionStorage` theo execution), ẩn mọi thứ ≤ seq đó ở cả Text/Terminal (Terminal: `reset()` + ghi phần mới). Log trên server, REST, tải log **không đổi**. Banner nhỏ: "Đã xóa màn hình đến dòng #N · **Hiện lại**" (hoàn tác) — tránh mất dữ liệu ngầm.
- **Không** có "xóa log trên server" trong WP này (liên quan retention/kiểm toán; nếu cần sau: `DELETE /executions/:id/output` có xác nhận — ngoài phạm vi, ghi ở rủi ro/câu hỏi).
- Khi tương tác (`tty`): "Xóa màn hình" vẫn chỉ phía client; muốn shell vẽ lại thì dùng phím `Ctrl+L` trong thanh phím gửi (mục 5.4), không gộp hai việc.

### 3.6 Cuộn, wrap, tải
- **Tự cuộn / ghim đáy** = công tắc hiện có (Tạm dừng/Tiếp tục), đổi nhãn thành "Tự cuộn" (`aria-pressed`) + nút **"↓ N dòng mới"** khi đang cuộn lên (Text: theo `scrollTop`, đã có ngưỡng `FOLLOW_THRESHOLD`; Terminal: `terminal.onScroll` + `buffer.active.viewportY < baseY`). Terminal tự giữ vị trí khi người dùng cuộn lên (hành vi xterm).
- **Wrap**: Text — công tắc `pre-wrap` ↔ `pre` + cuộn ngang (lưu pref). Terminal — luôn wrap theo số cột; nút bị vô hiệu kèm tooltip giải thích.
- **Tải log**: menu "Tải log": *gốc* (`logUrl`, như cũ), *văn bản thuần* (`logUrl?plain=1`: server bỏ ANSI/OSC, `\r\n`→`\n`; tái dùng hàm làm sạch của `GET /terminals/:id/log` ở `packages/host/src/terminal`/modules — **là thay đổi server nhỏ, tùy chọn, thuộc FB-C4**; nếu hoãn thì dùng bản client-side), *phần đang lọc* (Blob client, `plain`).
- Cỡ chữ/scrollback Terminal lấy từ `dwp.terminals.settings.v1` (cùng cài đặt với màn Terminals); nút "Cài đặt hiển thị" không nhân bản ở đây.

### 3.7 Tùy chọn lưu
`dwp.exec.output.v1` = `{ mode: 'text'|'terminal', wrap: boolean, tintStderr: boolean }`. Lọc/tìm/clear **không** lưu. Mặc định `mode:'text'` (không hồi quy; đề xuất, hỏi ở mục 7).

---

## 4. Phát hiện URL/cổng và nút "Mở web / Swagger / App"

Toàn bộ ở **client** (`output-links.ts`, `useExecutionEndpoints.ts`), không thêm API server. Nguồn, theo độ tin cậy giảm dần:

1. **Cổng đang lắng nghe, đối chiếu ports module (xác nhận)**: poll `GET /ports` (hiện có, `listPorts`) khi execution `running`: nhịp 2 s trong 20 s đầu, sau đó 10 s; chỉ khi viewer hiển thị và tab trang đang visible. Lấy listener có `owner.executionId === execution.id` (hậu duệ kế thừa executionId). Mỗi listener → endpoint `listening` `http://localhost:PORT/` (địa chỉ `0.0.0.0`/`::`/`127.0.0.1`/`::1` đều quy về `localhost`). Cổng cấu hình sẵn của action (`ActionDto.port`) chỉ dùng để **xếp hạng** (đưa lên đầu) và gắn nhãn "cổng cấu hình", không tạo link nếu chưa listening.
2. **URL trong output**: quét `plain` của dòng mới, regex `\bhttps?://[^\s"'<>)\]]+` (cắt dấu câu cuối), cộng các mẫu thông dụng: `Local:`/`Network:` (Vite), `Running on` (Flask), `Uvicorn running on`, `Listening on`, `Server running at`, `ready on`, `started server on`.
3. **"listening on" chỉ có cổng** (không có host): `(listening|started|running|serving|ready|available)\b[^\n]{0,60}?\b(?:on|at)\b[^\n]{0,30}?(?:port\s*|:)(\d{2,5})`, `Tomcat started on port(s): 8080`, `port\s+(\d{2,5})` kèm từ khóa trên cùng dòng → ứng viên `http://localhost:PORT/` trạng thái **`detected`** ("đoán", chưa xác nhận) cho tới khi nguồn (1) xác nhận.
4. **Swagger/docs (gợi ý, không dò mạng)**: nếu URL trong output có path chứa `swagger|openapi|api-docs|redoc|/docs` → liệt kê đúng URL đó, nhãn "Swagger/API docs". Nếu chỉ có gốc `http://localhost:P/` đã `listening` và project có `framework` đã biết (vd `Spring Boot` → `/swagger-ui/index.html`, `/v3/api-docs`; `FastAPI` → `/docs`, `/redoc`, `/openapi.json`; `NestJS` → `/api`, `/api-docs`; `ASP.NET` → `/swagger`) thì thêm các mục **"gợi ý (chưa kiểm tra)"** trong menu. **Không** tự gửi HEAD/GET để dò (tránh chạm vào dịch vụ cục bộ khác, CORS, và lộ tác dụng phụ); đề xuất dò phía server là việc tùy chọn tương lai.

**Trạng thái endpoint:** `listening` (ports xác nhận) · `detected` (chỉ thấy trong output) · `ended` (execution đã kết thúc → chỉ hiện chữ + nút Sao chép, **không** có nút Mở vì ứng dụng đã dừng). Khử trùng theo `origin+path`, tối đa 20 mục (mới nhất ưu tiên), mỗi URL ≤2048 ký tự.

**Chính sách link an toàn — `parseSafeUrl(raw): SafeUrl | null` (một hàm duy nhất, dùng cho mọi nơi tạo link):**
- Chỉ `http:`/`https:`; **từ chối** có userinfo (`user:pass@`), ký tự điều khiển/khoảng trắng, cổng ngoài 1–65535, độ dài >2048; không bao giờ đưa chuỗi gốc vào `href` mà dùng `new URL(raw).href` đã chuẩn hóa.
- Host: **loopback** (`localhost`, `127.0.0.0/8`, `::1`) hoặc `0.0.0.0`/`::`/`[::]` (quy về `localhost`) → tin cậy, mở thẳng.
- Host khác (IP LAN, `*.local`, tên máy, host ngoài): chỉ được liệt kê khi **xuất hiện trong output của chính execution này**, gắn nhãn **"ngoài localhost"**, và **bắt buộc xác nhận** (Modal nêu rõ host, "Ứng dụng đang gửi địa chỉ này; chỉ mở nếu bạn tin") mỗi lần mở; không tự suy ra host từ nguồn nào khác (kể cả ports module — nó chỉ cho cổng).
- Mở bằng `<a href target="_blank" rel="noopener noreferrer">` (hoặc `window.open(url,'_blank','noopener,noreferrer')` sau click của người dùng). **Không bao giờ tự mở** khi phát hiện; chỉ phát thông báo `role=status` "Phát hiện ứng dụng tại http://localhost:3000".
- Hiển thị URL dưới dạng text node (không HTML); tooltip/aria nêu đầy đủ URL đích.
- Liên kết trong output: Text mode — token URL hợp lệ (qua `parseSafeUrl`) thành `<a>` cùng chính sách; Terminal — `terminal.registerLinkProvider` (API công khai, **không thêm `addon-web-links`**) dùng cùng regex/validator, kích hoạt bằng `Ctrl/Cmd+click`; đặt `linkHandler` của xterm để **OSC 8** (siêu liên kết do chương trình tự phát) đi qua `parseSafeUrl` thay vì mở tùy ý; `allowNonHttpProtocols` không bật.

**UI:** nút tách `Mở ▾` ở toolbar (ẩn khi không có endpoint): nút chính = endpoint `listening` đầu tiên (ưu tiên cổng cấu hình), menu liệt kê *Ứng dụng*, *Swagger/API docs*, *Cổng khác đang lắng nghe*, *Gợi ý*, mỗi dòng có nút Sao chép. Cổng TCP không rõ giao thức (vd 5432) vẫn liệt kê dưới "Cổng khác đang lắng nghe" kèm chữ "giao thức không rõ".

---

## 5. UX

### 5.1 Wireframe — chi tiết Project / `/executions/:id` (≥1024 px)
```
┌ Output ───────────────────────────────────────────────────────────────────────────┐
│ ( Text | Terminal )  [stdout|stderr|all]  Mức: [Error][Warn][Info][Debug]         │
│ [🔎 Lọc… ........] [.*] [Aa] [Đảo]   n/N dòng   · [Tìm] · [Wrap] · [Tự cuộn ◉]    │
│ [Sao chép ▾] [Xóa màn hình] [Tải log ▾]                  [Mở ▾ localhost:3000]    │
├───────────────────────────────────────────────────────────────────────────────────┤
│ ⚠ Đang lọc: 12/340 dòng – chỉ xem (terminal)             [Bỏ lọc]                 │
│ ℹ Đã xóa màn hình đến dòng #118                           [Hiện lại]               │
│ ┌ log / terminal ────────────────────────────────────────────────────────────────┐ │
│ │ stdout  Server listening on http://localhost:3000  ← link                       │ │
│ │ stderr  WARN deprecated API                                                     │ │
│ │ …                                                              [↓ 12 dòng mới]  │ │
│ └─────────────────────────────────────────────────────────────────────────────────┘ │
│ (tty) [☐ Cho phép nhập]   Phím: [Esc][Tab][Ctrl+C][Ctrl+D][↑][↓]   ⌨ Ctrl+Shift+M  │
└───────────────────────────────────────────────────────────────────────────────────┘
```
Thanh tìm (overlay góc phải trên của vùng log, như `TerminalPane`): `[ tìm… ][Aa][.*] k/n [↑][↓][✕]`.

### 5.2 Wireframe — compact (Bảng dưới, một hàng, <640 px)
```
[Chọn execution ▾] (Text|Term) [stdout▾] [🔎] [Mở ▾] [⋯]      ← ⋯ = Lọc nâng cao, Wrap,
                                                                Sao chép, Xóa, Tải log, Tự cuộn
```
Nút chỉ có icon có `aria-label` + tooltip (đồng bộ cách `compact` hiện nay). Thanh Tìm/Lọc mở thành hàng thứ hai khi bật.

### 5.3 Responsive
≥1024: toolbar hai hàng như trên. 640–1023: gộp *Wrap/Xóa/Tải log* vào `⋯`. <640 hoặc `compact`: chế độ một hàng; lọc theo mức/regex nằm trong `Popover` (`ToolPopover` của ListView v2: focus vào, Tab xoay vòng, Esc trả focus). Terminal tự refit bằng `ResizeObserver` + `isFittable` (không đo 0×0 khi tab/Bảng dưới ẩn). Chiều cao: lấp đầy vùng chứa (một vùng cuộn duy nhất theo quy tắc LR-1).

### 5.4 A11y & phím tắt
- Chuyển chế độ: `Segmented`/radio-group có nhãn "Kiểu hiển thị output"; chế độ **Text là đường truy cập chính** (`role="log"`, `aria-live="off"`, như hiện nay). Terminal: `role="group"` + nhãn, xterm **không** đọc từng dòng (screen-reader mode vẫn chỉ opt-in qua cài đặt Terminals); thông báo trạng thái ngắn qua một live region lịch sự (copy xong, đang lọc, phát hiện URL, mất kết nối).
- Bẫy phím: terminal **chỉ xem** — `attachCustomKeyEventHandler` trả `false` cho Tab/Shift+Tab/Esc để focus rời được; terminal **tương tác** bật "Cho phép nhập" mới nhận phím, kèm lối thoát `Ctrl+Shift+M`/`Esc Esc`/nút "Rời terminal" như `TerminalPane` (xác minh khi cài đặt).
- Không dùng màu đơn độc: mức lỗi có chữ/nhãn, stderr giữ nhãn kênh, link `ended` có chữ; tương phản theo token (`terminalTheme`, `--dwp-output-stderr`).
- Phím: `Ctrl+Shift+S` tìm · `Enter`/`Shift+Enter`, `F3`/`Shift+F3` · `Esc` đóng thanh tìm · `Ctrl+Shift+C` copy vùng chọn (Terminal) · `End`/`Ctrl+End` về cuối khi focus vùng log · `Ctrl+L` xóa màn hình **chỉ khi** focus ở vùng Text (không ở terminal tương tác) · Thêm nhóm "Output" vào bảng phím tắt `?` (đã có cơ chế cheat sheet). Mọi phím nằm trong thanh công cụ dưới dạng nút bấm được (không phím-chỉ).
- `prefers-reduced-motion`: không animation thêm.

### 5.5 Kế hoạch khóa i18n (`vi` gốc kiểu + `en` đủ khóa; ratchet `scripts/check-i18n.mjs` giữ 0)
Thêm vào `apps/web/src/i18n/locales/{vi,en}/executions.ts`, tiền tố `exec.out.*`:
`mode.{label,text,terminal,hintText,hintTerminal}` · `filter.{label,placeholder,regex,case,invert,invalidRegex,levels,level.error|warn|info|debug,count,active,clear}` · `search.{open,placeholder,case,regex,prev,next,close,result,none,partial}` · `copy.{label,selection,visible,all,done}` · `clear.{label,done,restore}` · `follow.{label,jump}` · `wrap.{label,terminalDisabled}` · `download.{label,raw,plain,filtered}` · `open.{label,app,swagger,others,hints,copy,external,externalConfirmTitle,externalConfirmBody,detected,listening,ended,unknownProto,announce}` · `tty.{runInTerminal,allowInput,inputOff,notInteractive,rerunInTty,restartLost,pasteConfirm,keys,leave,experimentalWindows}` · `readonly.banner`. Nhãn tên enum dùng `labelTable` hiện có. Cập nhật `docs/design/12-glossary.md`: "Terminal view", "Tương tác (TTY)", "Xóa màn hình" (không xóa log).

---

## 6. Gói công việc

Quy ước: ước lượng ngày-người gồm test; mỗi WP kết thúc xanh typecheck/lint/vitest (+ e2e khi nêu). Xung đột file: `OutputViewer.tsx`, `executions.css`, `locales/*/executions.ts`, `TerminalPane.tsx` (chỉ import clipboard) — báo chủ các WP khác trước khi sửa.

### Pha 1 — Terminal view + công cụ (không đổi server/contract)
| WP | Nội dung | File (phạm vi) | Test | Ước lượng |
|---|---|---|---|---|
| **FB-C1** Lõi dòng + lọc/tìm/copy/clear cho Text | `output-lines.ts`, `output-filter.ts`, `output-search.ts`, `OutputToolbar.tsx`, đổi `OutputViewer` sang danh sách dòng (link-ready), wrap, clear view, copy, tải phần lọc, i18n vi/en | `apps/web/src/screens/executions/{output-lines,output-filter,output-search}.ts`, `OutputToolbar.tsx`, `OutputViewer.tsx`, `executions.css`, `i18n/locales/*/executions.ts` | vitest: gộp dòng qua ranh giới chunk, bỏ ANSI/`\r`, level + kế thừa, regex lỗi/ReDoS, `clearedAtSeq`, focusSeq vẫn đúng; `test/executions/*` hiện có không vỡ | 2.5 |
| **FB-C2** Terminal view (xterm chỉ xem) | `ExecutionTerminal.tsx` (nạp động xterm/fit/search, ghi theo `seq` tăng dần, `convertEol`, tô stderr, dựng lại khi lọc/clear/đổi chế độ theo lô, follow/↓ mới, copy buffer), `OutputModeSwitch` + `useOutputPrefs`, tách `copyText` → `design-system/clipboard.ts` | `apps/web/src/screens/executions/{ExecutionTerminal.tsx,terminal-writer.ts,useOutputPrefs.ts}`, `design-system/clipboard.ts` (+import ở `TerminalPane.tsx`), `OutputViewer.tsx` | vitest `terminal-writer` (thứ tự seq, truncated→bỏ dòng dở đầu, rebuild theo lô, không ghi trùng); jsdom mock xterm cho mount/unmount/refit; e2e mock: đổi chế độ giữ dữ liệu, tìm, copy, clear/Hiện lại | 3 |
| **FB-C3** URL/cổng + nút Mở | `output-links.ts` (`parseSafeUrl`, mẫu regex, heuristics swagger theo framework), `useExecutionEndpoints.ts` (poll ports có nhịp/điều kiện), `OpenAppMenu.tsx`, link hóa trong Text, `registerLinkProvider` + `linkHandler` cho Terminal | `apps/web/src/screens/executions/{output-links.ts,useExecutionEndpoints.ts,OpenAppMenu.tsx}`, `ExecutionTerminal.tsx` (phần link), `i18n` | vitest bảng mẫu cho ≥25 dòng log thực (Vite, Next, Flask, Uvicorn, Spring, Express, Nest, .NET) gồm ca độc hại: `javascript:`, `user:pass@`, `http://evil.com@127.0.0.1`, `localhost.evil.com`, cổng 0/70000, URL 5 KB; đối chiếu ports với `executionId`; `rel="noopener noreferrer"`; e2e: không bao giờ tự mở, host ngoài cần xác nhận, `ended` không có nút Mở | 2.5 |
| **FB-C4** Tích hợp, compact, a11y, tài liệu | Nối vào 3 màn host (`ProjectDetailScreen`, `ExecutionDetailScreen`, `OutputTab`), toolbar compact/overflow, phím tắt + cheat sheet, tùy chọn `?plain=1` ở `GET /executions/:id/log` (nhỏ, có thể hoãn), axe + ma trận viewport, báo cáo UX, cập nhật `docs/04`, `docs/14-executions-contract.md`, `docs/05-uiux-spec.md`, STATUS | `apps/web/src/{panels/OutputTab.tsx,screens/projects/ProjectDetailScreen.tsx,screens/executions/ExecutionDetailScreen.tsx}`, `apps/web/e2e/execution-output.spec.ts`, `docs/ux-reviews/execution-output.md`, (tùy chọn) `apps/server/src/routes/executions.ts` + test | e2e Playwright (mock) 390/768/1024/1280 × sáng/tối, axe 0 vi phạm, không cuộn cả trang (AC bố cục LR-1), `test/panels/bottom-panel.test.tsx` giữ xanh; **cổng UX `ui-ux-owner`** | 2 |

Thứ tự: **C1 → (C2 ∥ C3 phần Text) → C3 phần Terminal → C4**. Kết thúc Pha 1 ≈ 10 ngày; dừng ở đây đã trả lời đủ feedback trừ "tương tác thật".

### Pha 2 — Chạy trong Terminal tương tác (sau khi người dùng duyệt mục 7)
| WP | Nội dung | File (phạm vi) | Test | Ước lượng |
|---|---|---|---|---|
| **FB-C5** Contract + storage + host PTY | `tty` ở `RunActionRequestSchema`/`ExecutionDto`/migration, `ProcessCommand.tty`, `ProcessDriver.write/resize` (tùy chọn), `PtyProcessDriver` + `CompositeProcessDriver`, wiring `ExecutionRunner`/`ExecutionService` (rerun/retry giữ `tty`, không adopt), cờ `executions.tty` ở `/health`, `DWP_EXEC_TTY` | `packages/contracts/src/executions.ts`, `packages/storage/src/migrations/00NN-execution-tty.sql` + repository, `packages/host/src/process/pty-runner.ts` (+ `host.ts`, adapter linux/win32), `packages/modules/src/executions/{execution-runner,service}.ts`, `apps/server/src/routes/{executions,health}.ts` | vitest host với PTY giả (`spawn` hook có sẵn): `useShell` ghép lệnh đúng, `TERM`, exit/signal, kill cây, không adopt; module: log vẫn đủ seq; migration up; API rerun giữ `tty`; **e2e PTY thật trên Linux** (kiểu `terminals-real`) | 4 |
| **FB-C6** WS input/resize + giới hạn | `execution_input`/`execution_resize`, guard (đã subscribe/`running`/`tty`), tách `TokenBucket` dùng chung với `terminal-socket.ts`, mã lỗi mới, không log nội dung | `packages/contracts/src/realtime.ts`, `apps/server/src/realtime/{routes.ts,execution-socket.ts,terminal-socket.ts(tách bucket)}`, `docs/04`, `docs/14` | vitest socket: chưa subscribe → `NOT_SUBSCRIBED`; execution pipe → `NOT_INTERACTIVE`; đã kết thúc → `NOT_RUNNING`; flood bị chặn; quá 64 KiB bị từ chối; nội dung không xuất hiện trong log (spy logger) | 2 |
| **FB-C7** UI tương tác | Tùy chọn "Chạy trong Terminal" (ActionsPanel/`ProjectExecutionControls.start` thêm `tty`, ẩn khi thiếu cờ), "Cho phép nhập", thanh phím gửi, resize, xác nhận dán nhiều dòng, banner pipe/`lost`/Windows thử nghiệm, nút "Chạy lại trong Terminal", Text-mode cho `tty` (ẩn bộ lọc kênh) | `apps/web/src/screens/actions/ActionsPanel.tsx`, `screens/projects/executions.tsx`, `screens/executions/{ExecutionTerminal.tsx,TtyInputBar.tsx}`, `api/executions.ts`, `api/features.ts`, i18n | vitest hook nhập (hàng đợi, rate, không gửi lại phím lúc mất kết nối — theo mẫu `terminal-stream.ts`); e2e thật Linux (chạy `python`/`read` tương tác, Ctrl+C, Dừng); **Windows: checklist kiểm tay (chưa tự động)**; cổng UX | 3 |

Thứ tự Pha 2: **C5 → C6 → C7**. ≈ 9 ngày. Tổng ≈ 19 ngày-người; có thể giao hai người (Pha 1: C2∥C3).

Kiểm chứng hoàn tất của từng WP: typecheck, eslint, prettier, `npm test`, ratchet i18n, e2e liên quan; ghi vào `docs/STATUS.md` và file markdown bàn giao theo quy trình của dự án.

---

## 7. Rủi ro và câu hỏi cần người dùng quyết

### Rủi ro
| # | Rủi ro | Giảm thiểu |
|---|---|---|
| R1 | Execution `tty` **không sống sau restart backend** (khác pipe) | UI nói rõ; `failed/INTERRUPTED`; mặc định vẫn là pipe |
| R2 | **Windows ConPTY chưa kiểm chứng**; ConPTY vẽ lại màn hình → log/Text lệch | Pha 2 sau cờ, mặc định tắt trên Windows, checklist kiểm tay, gắn "thử nghiệm" |
| R3 | Regex người dùng nhập gây treo UI (ReDoS) | Giới hạn độ dài/dòng, kiểm tra tĩnh, xử lý theo lô; mặc định chuỗi thường |
| R4 | Hiệu năng: dựng lại xterm khi lọc/đổi chế độ với 5000 entry; bộ nhớ nhân đôi (log + dòng) | Gộp dòng tăng dần, ghi xterm theo lô có callback, chỉ giữ dòng của vùng đệm 5000 entry; scrollback xterm ≤ cài đặt Terminals |
| R5 | Lọc ở Terminal phải "dựng lại" (xterm không ẩn dòng) → TUI/cursor-addressing vỡ khi lọc | Chỉ lọc theo dòng; banner "chỉ xem"; không áp dụng cho alternate screen |
| R6 | Phát hiện URL sai/giả mạo (output do chương trình bất kỳ viết) | `parseSafeUrl` duy nhất, host ngoài phải xác nhận, không tự mở, không dò mạng |
| R7 | OSC 8/escape độc hại trong output xterm | `linkHandler` qua `parseSafeUrl`, không bật clipboard/title addon, không `dangerouslySetInnerHTML` |
| R8 | Bẫy phím a11y trong xterm | Chế độ chỉ xem nhả Tab/Esc; tương tác cần bật tường minh + lối thoát; Text mode là đường truy cập chính |
| R9 | Xung đột file với WP khác (`OutputViewer`, `executions.css`, i18n, migration số) | Báo trước; migration đánh số khi gộp; FB-C chỉ động `TerminalPane` ở dòng import |
| R10 | Poll `GET /ports` tốn (quét process) | Chỉ khi running + visible; nhịp 2 s→10 s; hủy khi execution kết thúc; có thể thêm filter `executionId` phía server sau |
| R11 | Mất đồng bộ thứ tự stdout/stderr (hai pipe) khi gộp dòng | Gộp dòng dở **theo từng luồng**; không hứa thứ tự tuyệt đối giữa hai luồng ở chế độ pipe (PTY thì đúng thứ tự) |

### Câu hỏi cho người dùng (mỗi câu có mặc định đề xuất để không chặn Pha 1)
1. **Có cần tương tác thật (PTY, Pha 2) ngay vòng 3 không?** Đề xuất: làm Pha 1 trước, duyệt riêng Pha 2.
2. Chế độ hiển thị **mặc định**: Text hay Terminal? Đề xuất: Text, ghi nhớ lựa chọn của người dùng.
3. Chấp nhận execution chạy trong Terminal **không sống sót khi backend khởi động lại** (khác execution pipe hiện tại)?
4. **Windows**: chấp nhận Pha 2 tắt mặc định trên Windows cho tới khi kiểm chứng ConPTY?
5. **"Clear"**: chỉ xóa màn hình (có "Hiện lại"), **không** xóa log trên server — đồng ý? (Xóa log server cần quyết riêng về retention.)
6. **Mở host ngoài localhost** (IP LAN/tên máy xuất hiện trong output): cho phép kèm xác nhận mỗi lần, hay chặn hẳn? Đề xuất: cho phép + xác nhận.
7. **Gợi ý Swagger theo framework** (không kiểm tra mạng) có đủ không, hay muốn server dò `HEAD` trên loopback để xác nhận trước khi hiện? Đề xuất: không dò.

---

## 8. Trạng thái triển khai Pha 1 (2026-12-05)

Đã làm FB-C1..C4 (không đổi server/contract, không thêm thư viện). Điểm lệch so với thiết kế:
- **Lọc chạy đồng bộ có giới hạn** (mẫu ≤200 ký tự, chỉ thử 4.000 ký tự đầu mỗi dòng, 200k dòng tối đa) thay vì chia lô; đo 50.000 dòng: lọc chữ ≈28 ms, regex ≈18 ms.
- **Poll `GET /ports` có điều kiện**: chỉ khi execution đang chạy, tab hiện, và output đã nhắc tới URL/cổng (hoặc action có cổng cấu hình); 2 s trong 20 s đầu rồi 10 s. Cổng chỉ do module ports thấy mà output không nhắc vẫn hiện nếu đang có poll.
- **Mở link** dùng `window.open(url,'_blank','noopener,noreferrer')` sau click qua một hook duy nhất `useOpenLink`; link tới host ngoài localhost trong Text **không có `href`** (chuột giữa / "mở tab mới" không né được hộp xác nhận).
- **Terminal tắt khi có `?focus=`**: dòng được chọn chỉ có trong Text (Terminal bị disable kèm giải thích).
- Terminal không vẽ khi nằm ngoài màn hình (hành vi của xterm) — e2e phải cuộn vào khung trước khi đọc.
- `ExecutionDetailScreen`/Bảng dưới chưa truyền `framework`/`configuredPort` (chỉ Project detail có sẵn dữ liệu): gợi ý Swagger theo framework chỉ xuất hiện ở Project detail.

Mã: `screens/executions/{output-lines,output-filter,output-search,output-prefs,output-links,terminal-writer,terminal-links}.ts`, `{OutputToolbar,ExecutionTerminal,OpenAppMenu}.tsx`, `useExecutionEndpoints.ts`, `design-system/clipboard.ts`. Test: `test/executions/*` (đơn vị + mount xterm giả), `e2e/execution-output.spec.ts`, `e2e/execution-terminal.spec.ts`.
