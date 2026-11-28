# Research — Developer Workspace Portal

**Date:** 2026-11-25  
**Status:** Decisions resolved; platform verification remains a delivery task.

## 1. Product and architecture baseline

**Decision:** Implement the full product as sequential, independently testable phases. The checkout initially contained no application source or package manifests; Setup and base Foundational tasks are now implemented, with the remaining product stories staged behind the T013 UX gate.

**Rationale:** The product spans 15 modules with explicit dependencies. The repository roadmap already groups them into foundation, projects/environments, execution/terminal, process/port/Git, workspace/workflow, and monitoring/data-management phases. A single unbounded implementation would not provide verifiable milestones.

**Alternatives considered:**
- One monolithic implementation: rejected because the product is too broad to validate safely as one increment.
- Ad hoc isolated modules: rejected because they would bypass documented dependencies and safety boundaries.

## 2. Application stack

**Decision:** Retain the documented Node.js/TypeScript modular monolith, npm workspaces, Fastify/WebSocket service, SQLite storage, host adapters, React/Vite UI, and Ant Design 6 design system.

**Rationale:** These decisions are already ratified in `docs/02-architecture.md`, `docs/08-ux-governance.md`, and `.specify/memory/constitution.md`; the user approved preserving them. The current Ubuntu host provides Node.js `22.22.1` and npm `9.2.0`.

**Alternatives considered:** The architecture document compares Node.js/TypeScript with Go and .NET and records the rationale for Node.js/TypeScript. Reopening this decision is not justified by the current workspace evidence.

**Ubuntu runtime evidence:** On Ubuntu 26.04, Node.js `22.22.1` successfully imported `node:sqlite`, created an in-memory database, ran a query, and closed it. Node emitted its ExperimentalWarning. Keep SQLite behind the documented storage interface and verify the selected production API and fallback behavior during foundation implementation.

**Platform limitation:** The current workspace has no dependencies or source tree, so this check does not verify Fastify, the browser UI, or PTY behavior on Ubuntu. The prior Windows PTY spike is recorded in `docs/09-wave1-brief.md`; Linux PTY behavior remains unverified until real integration tests run.

## 3. Product decisions confirmed during design review

### Workflow steps

**Decision:** Support action and user-configured local script steps, plus dependencies, sequential and parallel execution, conditions, retry, timeout, failure handling, cancellation, and output passing. The component inventory in `docs/design/06-component-inventory.md` already names Action, Parallel, Condition, Delay, and Script node types.

**Rationale:** This meets the user's request for arbitrary workflow scripts while retaining the documented local-only and safe-execution boundaries.

**Alternatives considered:** Limiting workflows to predefined action nodes would exclude the user's chosen arbitrary-script capability. Remote targets and uncontrolled shell defaults remain out of scope.

### Backup restore

**Decision:** Restore a validated configuration snapshot as an explicitly confirmed replacement; do not silently merge. Preserve the active state if restoration fails.

**Rationale:** This makes conflict behavior predictable and protects existing configuration.

### Desktop notifications

**Decision:** Provide in-app notifications and opt-in browser desktop notifications while the portal is open. If browser permission is denied, keep in-app history and report that desktop delivery was unavailable.

**Rationale:** This satisfies the product requirement without adding a separate desktop shell or background service.

## 4. Ubuntu setup and verification boundaries

**Decision:** Treat Ubuntu 26.04 as the active development and verification environment, while retaining Windows as a required v1 target.

**Evidence:** The host reports Ubuntu 26.04, Node.js `22.22.1`, and npm `9.2.0`. PowerShell Core `7.6.6` LTS was installed from the official release package after verifying its SHA-256 digest; it is only required here to run the repository's Specify template resolver.

**Source:** [Microsoft Learn — Install PowerShell on Ubuntu](https://learn.microsoft.com/powershell/scripting/install/install-ubuntu)

**Limitations:** Installing PowerShell does not verify application support on Ubuntu. The current foundation has passed its current Ubuntu unit, browser, typecheck, lint, and build checks; PTY, process lifecycle, Git, and feature-story Linux compatibility remain unverified until their real integration tests run.

## 5. Remaining verification work

These are implementation/validation tasks, not unresolved product choices:

- Confirm the selected PTY package and native prebuild on Ubuntu and Windows using interactive terminal tests.
- Verify SQLite schema migrations, secret-file permissions, and persistence on Ubuntu.
- Run process-tree termination, process identity, port inspection, and filesystem-guard integration tests on Ubuntu and Windows.
- Run the full typecheck, lint, unit/integration, and browser end-to-end suites on both target platforms.
- Measure output responsiveness, refresh recovery, accessibility, and responsive layouts against the success criteria.

No unresolved user clarification is required before planning.

## 6. PTY (US3, T037) — kết quả xác minh thực tế (2026-11-28)

**Decision (đã triển khai):** `@lydell/node-pty@1.1.0` (host), nạp lười bằng dynamic import khi mở phiên đầu tiên; không nạp được thì API trả `TERMINAL_PTY_UNAVAILABLE` thay vì làm sập backend. Giao diện dùng xterm.js 6 + addon fit/search, chỉ tải ở route Terminals.

**Đã xác minh trên Ubuntu 26.04 (Node 22.22.1, Chrome hệ thống):** PTY thật qua vitest (`packages/host/test/terminal/pty.test.ts`) và Playwright server thật (`apps/web/e2e/terminals-real.spec.ts`, 10 test): nhập/xuất, tiếng Việt + ANSI + tìm kiếm + tải log, resize khớp cols/rows, Ctrl+C, REPL (node, python3), nhiều phiên/split, reload không mất/trùng dòng, shell thiếu không bị thay thế, `cwd` ngoài project bị chặn, đóng phiên dọn cả cây tiến trình. Báo cáo UX: `docs/ux-reviews/terminals.md`.

**Giới hạn còn lại (không che giấu):**
- **Windows/ConPTY chưa kiểm**; prebuild native của `@lydell/node-pty` trên `windows-latest` chưa được chạy (CI mới có file, chưa chạy thật).
- PTY chỉ sống trong bộ nhớ backend: backend restart ⇒ phiên `running` chuyển `lost` (không re-adopt).
- Replay scrollback sau reload không khôi phục màn hình phụ (alt-screen).
- Chưa kiểm screen reader thật, WebGL renderer, IME.
