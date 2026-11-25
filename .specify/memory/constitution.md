# Developer Workspace Portal Constitution

## Core Principles

### I. Local-first, Localhost-only (NON-NEGOTIABLE)
Backend bind `127.0.0.1` mặc định, không cần quyền admin/root. Mọi API thao tác host (exec, PTY, fs) bắt buộc có token phiên + kiểm tra `Origin`/`Host`. Không mở network exposure trước khi có thiết kế authN/authZ riêng.

### II. Host Abstraction
Mọi tương tác OS (process, PTY, port, fs, shell detect, launch ngoài) đi qua interface trong `packages/host` với adapter `win32`/`linux`(+`darwin` stub). Cấm rải lệnh OS-specific ngoài adapter.

### III. Safe Execution
Ưu tiên `executable + args[]`; chỉ dùng shell khi action khai báo tường minh. Không bao giờ kill process không do hệ thống quản lý nếu thiếu xác nhận rõ ràng của người dùng. Hủy/kill phải dọn cả cây process (Job Object / process group).

### IV. Process ≠ Browser
Đóng/refresh trình duyệt KHÔNG dừng process được quản lý. Phân biệt rạch ròi: Action (định nghĩa) / Execution (lần chạy) / OS Process / Terminal Session.

### V. Spec-Driven & Traceable
Mỗi tính năng: spec → acceptance criteria → plan → tasks → test. ID yêu cầu (`FR-xx`, `NFR-xx`) truy vết tới task (`T-xxx`) và test. Không tuyên bố hoàn thành khi chưa implement + verify.

### VI. Test-First cho logic lõi
Unit test bắt buộc cho: env resolution, command construction, state machine execution, dependency graph, port conflict, process lifecycle. Integration test chạy process thật (stdout/stderr, PTY, kill tree, git thật trên repo tạm). E2E bằng Playwright.

### VII. Real over Mock
Mock chỉ cho prototype UI; sản phẩm cuối dùng implementation thật. Báo cáo cuối phân biệt: verified / partially verified / not implemented / limitations.

### VIII. UX là tiêu chí nghiệm thu (NON-NEGOTIABLE)
Design system duy nhất: **Ant Design 6** + token riêng. Agent `ui-ux-owner` sở hữu design system/shell và có quyền chặn (UX gate) theo rubric `docs/08-ux-governance.md`. Mọi màn hình có loading/empty/error state, phím tắt, a11y, dark+light; không Done nếu UX gate chưa Pass. Terminal không render vô hạn DOM (xterm.js + scrollback giới hạn).

### IX. Non-destructive & Secrets-safe
Auto-detect chỉ gợi ý, không ghi đè. Không sửa file dự án khi chưa backup/xác nhận. Secret được mask trong UI/log; export không kèm secret trừ khi opt-in.

## Ràng buộc kỹ thuật
- Stack: Node.js ≥ 22 + TypeScript (strict), Fastify + `ws`, SQLite qua `node:sqlite`, PTY qua `@lydell/node-pty` (prebuilt), React + Vite + Ant Design 6 + xterm.js. Không thêm dependency lớn khi chưa nêu trade-off.
- REST cho cấu hình; WebSocket cho output/trạng thái realtime, có `seq` để khôi phục sự kiện bị lỡ.
- Log output lưu file (ring + rotate), không nhét SQLite; retention cấu hình được.
- Runtime state tách khỏi persistent config.

## Quy trình & Quality Gates
- Trước khi sửa code: trình bày kế hoạch, chờ duyệt (theo CLAUDE.md người dùng).
- Mỗi PR/phase: `npm run typecheck`, `npm run lint`, `npm test` xanh; giới hạn nền tảng được ghi trong tài liệu tương thích.
- Không commit lên `main` trực tiếp; không thêm dependency mới ngoài kế hoạch mà chưa hỏi.
- Sau mỗi phase cập nhật `docs/STATUS.md` (tiếng Việt, compact) để phiên làm việc khác tiếp tục.

## Governance
Constitution cao hơn mọi thực hành khác. Sửa đổi cần ghi lý do + tác động vào `docs/`. Độ phức tạp phải được biện minh bằng yêu cầu.

**Version**: 1.0.0 | **Ratified**: 2026-11-21 | **Last Amended**: 2026-11-21
