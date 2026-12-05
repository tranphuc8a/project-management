# 09 — Wave 1 Brief (dùng chung cho mọi agent)

## Quyết định đã chốt (sau review UX-0)
- Duyệt các điểm lệch ở `docs/design/05-design-tokens.md` §0 (tertiary `#8b949e`, viền control `#6e7681`, chữ primary dark `#0d1117`, Running `#56d364`≠Succeeded `#3fb950`, light primary `#0969da`, icon `@ant-design/icons`).
- Dependency duyệt: `@fontsource/inter`, `@fontsource/jetbrains-mono`, `dagre`. **Không** thêm `antd-style` (dùng antd token + CSS vars/CSS modules). Fuzzy search tự viết.
- `/_ds`: chỉ có ở dev (`import.meta.env.DEV`) **hoặc** khi `VITE_DS=1`.
- Mật độ mặc định: compact (đổi được trong Settings).
- SecretField: copy xong tự xóa clipboard sau 30s (best-effort, có toast thông báo).
- Phím tắt mới (`g`+chữ, `Ctrl+Shift+F5`, `Ctrl+,`, `Ctrl+Shift+M`) chốt như đề xuất. Command palette: `Ctrl/⌘+K`, nhưng khi terminal đang focus dùng `Ctrl+Shift+P`.
- Workflow Builder ở 768px: chỉ xem; sửa canvas khuyến cáo ≥1024px.
- Spike đã đạt: `node:sqlite` + `@lydell/node-pty` chạy tốt trên Node 24/Windows (R1, R5 đóng).

## Bộ khung đã có (KHÔNG tạo lại)
Monorepo npm workspaces, ESM, TypeScript strict. Package: `@dwp/contracts`, `@dwp/core`, `@dwp/host`, `@dwp/storage`, `@dwp/server` (apps/server), `@dwp/web` (apps/web). Package thư viện export TS source trực tiếp (`main: ./src/index.ts`), không có bước build. Import nội bộ có đuôi `.ts` (ví dụ `./errors.ts`).
Cấu hình gốc: `tsconfig.base.json`, `vitest.config.ts` (project `unit` = `packages/*/test/**/*.test.ts` + `apps/server/test/**/*.test.ts`; project `web` = `apps/web/test/**/*.test.{ts,tsx}`, jsdom), `eslint.config.js`.
Contracts sẵn: `errors.ts` (AppError, ErrorCode), `ws.ts` (WsEnvelope, WsClientMessage), `system.ts` (HealthResponse, AppSettings).

## Quy tắc chung (bắt buộc)
1. **Chỉ sửa file trong phạm vi sở hữu của bạn.** Contracts: tạo/sửa file domain của riêng bạn trong `packages/contracts/src/` và thêm đúng MỘT dòng `export * from './x.ts';` vào `index.ts` (Edit nhỏ; nếu lỗi do xung đột thì đọc lại rồi thử lại).
2. **KHÔNG chạy `npm install` hay sửa `package.json`/lockfile.** Mọi dependency cần thiết đã cài. Cần gói mới → ghi vào báo cáo cuối, dùng giải pháp thay thế.
3. Chỉ chạy test/typecheck trong phạm vi của bạn: `npx vitest run --project unit packages/<pkg>` hoặc `npx vitest run --project web ...`; `npx tsc -p <pkg>/tsconfig.json`; `npx eslint <đường dẫn của bạn>`. Không chạy `npm run dev` kéo dài ở foreground; process nền phải tự dọn.
3b. **Windows:** luôn chạy vitest từ cwd có ổ đĩa HOA — `cd "C:/Users/tranphuc8a/Desktop/project-manager" && npx vitest run ...`. cwd chữ thường `c:` làm vitest nạp 2 bản module và MỌI test fail ("Cannot read properties of undefined (reading 'config')").
4. Test dùng process/FS/git/DB thật (tạo thư mục tạm bằng `os.tmpdir()`), dọn sạch sau test, không để process mồ côi. Mọi test phải có timeout hợp lý và không phụ thuộc mạng.
5. Windows là nền tảng chính trên máy này; code adapter phải có nhánh `linux` đúng (kiểm bằng review + test mock/`wsl` nếu có thể), nêu rõ phần chưa kiểm chứng.
6. Không commit git. Không sửa `docs/` ngoài file được giao; không sửa file của agent khác.
7. Code TypeScript strict, không `any` không cần thiết, không dead code, comment chỉ khi giải thích "tại sao". Lỗi nghiệp vụ dùng `AppError`.
8. Kết thúc: chạy typecheck + lint + test của phạm vi mình, rồi báo cáo ngắn (tiếng Việt): file đã tạo, API công khai, test đã chạy (kết quả thật), phần chưa làm/giới hạn, đề xuất. Không tuyên bố hoàn thành khi chưa chạy kiểm chứng.

## Hợp đồng liên package (đã thống nhất)
- **Storage:** `openDatabase(dbPath: string): Db` (tạo thư mục, bật WAL + foreign_keys, chạy migrations idempotent, `:memory:` được hỗ trợ); `createSettingsRepository(db)` → `{ get(): AppSettings; update(patch: Partial<AppSettings>): AppSettings }` (AppSettings từ contracts, giá trị mặc định khi chưa có).
- **Server:** cổng mặc định `7777`, bind `127.0.0.1`; env `DWP_PORT`, `DWP_DATA_DIR`, `DWP_TOKEN` (dev: `NODE_ENV!=='production'` mặc định token `dev-token`). `POST /api/v1/auth/session {token}` → set cookie `dwp_session` (HttpOnly, SameSite=Strict) trả 204; mọi `/api/v1/*` (trừ `/system/health`, `/auth/session`) và `/ws` cần cookie hoặc header `X-DWP-Token`; kiểm `Origin`/`Host` (dev cho phép `http://localhost:5173`, `http://127.0.0.1:5173`). REST: `GET /api/v1/system/health`, `GET/PUT /api/v1/settings`. WS `/ws` theo `docs/04-api-contract.md` (server.hello có `bootId`; `subscribe/unsubscribe/resume/ping`; ring buffer theo topic; `resume.snapshot` khi quá cũ).
- **Web infra:** REST client (`fetch`, cookie, map lỗi → `AppError`/`ApiError`), WS client (auto-reconnect backoff, resubscribe, `resume` theo `lastSeq` từng topic, đổi `bootId` ⇒ phát sự kiện refetch), bootstrap token từ `?token=` → `POST /auth/session` → xóa token khỏi URL; trạng thái kết nối cho status bar.
- **Host:** interfaces trong `packages/host/src/types.ts` (ProcessRunner, ProcessInspector, ProcessTerminator, PtyFactory, PortInspector, ShellDetector, FileSystemGuard, ExternalLauncher, `createHost(platform?)`), adapter `win32` / `linux` / `darwin` stub.
- **Core:** hàm thuần, không I/O, không import host/storage.
