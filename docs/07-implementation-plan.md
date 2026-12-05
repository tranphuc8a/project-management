# 07 — Implementation Plan & Roadmap

Truy vết: mỗi task `T-<phase><nn>` gắn FR/NFR; test ID `TST-*` nằm cạnh task. Chi tiết `tasks.md` sẽ sinh bằng `speckit-tasks` cho từng phase sau khi duyệt.

## Phase 0 — Discovery & Spec ✅ (tài liệu này)
Deliverables: docs/01–07, constitution. Cần **duyệt** trước khi code.

## Track UX (agent `ui-ux-owner`, chi tiết `08-ux-governance.md`)
- **UX-0** (trước code Phase 1): design brief, IA, user flows, wireframe 13 màn hình, chốt token → `docs/design/`.
- **UX-1** (song song Phase 1): design system Ant Design 6 + shell + trang `/_ds` + prototype Overview/Projects/Terminal để duyệt.
- **UX gate** cuối mỗi Phase 2–6: rubric 8 tiêu chí (≥4), có screenshot/Playwright/axe; không qua gate = không Done.
- **UX-7**: polish, a11y audit, onboarding, copywriting.

## Phase 1 — Foundation & Design System (NFR-01,02,05,06,07)
> T-106 nay do `ui-ux-owner` thực hiện theo Ant Design 6 (UX-1); FE feature agent chỉ ghép dữ liệu.
- T-101 Monorepo npm workspaces, tsconfig strict, ESLint, Vitest, scripts `dev/build/test/lint/typecheck`.
- T-102 **Spike PTY + node:sqlite trên Node 24/Windows** (quyết định R1, R5).
- T-103 `contracts` (Zod), error model, envelope WS.
- T-104 `storage`: migrations 0001, repos, settings.
- T-105 `server`: Fastify, auth token/cookie/Origin, WS gateway (seq/resume), health.
- T-106 `web`: Vite+React, design tokens, component library (§05), app shell (sidebar/header/bottom panel/status bar), command palette, theme.
- T-107 Kết nối FE-BE + reconnect; settings persist.
- AC: khởi động ổn định; cấu hình bền qua restart; UI nhất quán; test xanh.

## Phase 2 — Project & Environment (FR-01,07,09,10)
Project CRUD + import + detector registry; env profiles (kế thừa, secret, resolver trong `core` + unit test, import/export); terminal profiles + shell detect; UI profiles; settings.

## Phase 3 — Execution & Terminal Engine (FR-02,03,04 phần)
Action config UI/API; `ProcessRunner` + FSM + scheduler + queue; kill-tree; LogStore; WS output; output viewer; PTY terminals (tabs/split/reconnect); history/re-run. Integration: stdout/stderr thật, kill tree 3 tầng, cancel/timeout/retry, 10 execution đồng thời.

## Phase 4 — Process, Port, Git (FR-04,05,06)
Process registry/re-adopt/orphan; port inspector + conflict + gợi ý; Git module (status/log/graph/diff/ops với confirm) + UI; test trên repo tạm.

## Phase 5 — Workspace & Workflow (FR-08,11)
Workspace + dependency graph/topo + readiness/health + start/stop all; workflow DAG engine + builder UI + templates; xử lý lỗi một phần.

## Phase 6 — Monitoring & Advanced (FR-12,13,14,15)
Dashboard + metrics + analytics; notification center (+desktop); file explorer/editor (CodeMirror, backup); export/import/backup/restore.

## Phase 7 — Quality & Polish
Regression + E2E Playwright; cross-platform (Windows local + Linux qua WSL/CI); perf (output stress); security review (`codeguard`, `security-review`); UI/UX review; docs; đóng gói (`dwp` CLI/launcher).

## Chiến lược test theo phase
Unit (Vitest) cho `core`; Integration cho `host/storage/modules` với process/git/DB thật; E2E Playwright (luồng import→build→run→port→stop); cross-platform chạy suite riêng Win và WSL.

## Deliverables cuối
Source, spec, kiến trúc, schema, API doc, hướng dẫn setup/build/run, báo cáo tương thích, báo cáo test (kèm bằng chứng), known limitations, roadmap. Phân loại: verified / partially verified / not implemented / limitations.

## Quy trình mỗi phase
`speckit-specify` → `speckit-plan` → `speckit-tasks` → `speckit-analyze` → trình kế hoạch & chờ duyệt → `speckit-implement` → test+lint xanh → cập nhật `docs/STATUS.md` → `code-review`.
