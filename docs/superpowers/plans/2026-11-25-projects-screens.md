# Projects Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` or `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the Projects listing, detector review/import, and project detail run/stop journey using the approved responsive-table design.

**Architecture:** Keep the existing lightweight pathname navigation and Ant Design 6 shell. Add a typed same-origin API client with local-session bootstrap, TanStack Query-backed data loading, and focused listing/import/detail screens. Expose action summaries with project list items so Build/Run/Stop controls are available directly from the listing; retain one active execution per project in app state for this first story.

**Tech Stack:** React 19, TypeScript, Ant Design 6, TanStack Query 5, Fastify API, Vitest, Playwright, axe-core.

**Spec:** `docs/superpowers/specs/2026-11-25-projects-screens-design.md`; user-story requirements in `specs/001-developer-workspace-portal/spec.md` (US1, SC-001, SC-002).

## Global Constraints

- The product is local-first, single-user, and localhost-only.
- Ant Design 6 and the UX governance in `docs/08-ux-governance.md` are mandatory; new screens require loading, empty, error, keyboard, accessibility, responsive, dark/light, and UX-gate coverage.
- Detection and import never modify project files; import persists only explicitly accepted suggestions.
- Deleting a project record requires explicit confirmation and never removes local files.
- Ubuntu is the active implementation and verification environment; Windows remains a required v1 target and must be verified separately.
- Until the execution story adds scheduling/history, allow at most one active action per project in this UI slice.
- Do not add dependencies outside the approved architecture; the current workspace is not a Git repository, so do not plan commits.

## Review Focus

1. A rejected or unreadable local path must produce a typed path error and leave the project list unchanged. Test in the API client and import journey.
2. Duplicate, conflicting, and unknown detection states must never auto-import actions; duplicate points to the existing project, while conflict/unknown allow explicit metadata-only creation. Test each detector outcome.
3. Importing with zero selected suggestions must preserve the project but create no actions. Test the review flow.
4. A missing/expired local session must bootstrap once and retry the request; other API errors must remain visible and not be retried as success. Test the client.
5. A fast-completing action or repeated start/stop must not leave a stale Stop control or lose the execution identifier. Test the execution controls with mocked terminal and running states.

---

## File Structure

- Modify `packages/contracts/src/projects.ts`: define response DTOs, including list-item action summaries.
- Modify `apps/server/src/routes/projects.ts`: include action summaries in each bounded project-list item.
- Modify `docs/04-api-contract.md`: document the list-item summary required by one-click action controls.
- Create `apps/web/src/api/client.ts`: same-origin fetch, local-session bootstrap, typed API errors.
- Create `apps/web/src/api/projects.ts`: typed project, detection, import, action, and execution requests/query keys.
- Modify `apps/web/src/main.tsx`: mount a configured `QueryClientProvider`.
- Modify `apps/web/src/App.tsx`: route `/projects`, `/projects/import`, and `/projects/:id`; hold the active-execution map above route screens.
- Create `apps/web/src/screens/projects/ProjectsScreen.tsx`: searchable, sortable, filterable, groupable listing with responsive table/cards and quick controls.
- Create `apps/web/src/screens/projects/ProjectImportScreen.tsx`: path entry, detect/review, selective import, duplicate/conflict/unknown and manual-create states.
- Create `apps/web/src/screens/projects/ProjectDetailScreen.tsx`: metadata, modules, actions, execution output, run/stop, and confirmed record deletion.
- Create `apps/web/src/screens/projects/projects.css`: responsive layout additions using DWP CSS variables and Ant Design tokens.
- Create `apps/web/test/api/client.test.ts`: session bootstrap and typed API error tests.
- Create `apps/web/e2e/projects.spec.ts`: mocked screen-state coverage plus a real-server US1 journey, screenshots, and axe checks.
- Modify `apps/web/playwright.config.ts` only if needed to guarantee the real API and Vite proxy are available to the project journey.
- Update `docs/ux-reviews/` with screen-gate evidence and `docs/STATUS.md` only after the journey and UX gate pass.

## Task 1: Type the projects API and establish the web data layer

**Files:**
- Modify: `packages/contracts/src/projects.ts`
- Modify: `apps/server/src/routes/projects.ts`
- Modify: `docs/04-api-contract.md`
- Create: `apps/web/src/api/client.ts`
- Create: `apps/web/src/api/projects.ts`
- Modify: `apps/web/src/main.tsx`
- Test: `apps/web/test/api/client.test.ts`
- Test: `apps/server/test/projects/routes.test.ts`

**Interfaces:**
- `apiRequest<T>(path: string, init?: RequestInit): Promise<T>` returns the parsed JSON response envelope, resolves `undefined` for 204 responses, or throws a typed `ApiClientError`.
- `ProjectListItemDto` contains the existing project fields plus `actions: Array<{ id: string; category: string; name: string }>`; do not expose executable, arguments, or working directory in list summaries.
- `listProjects(query): Promise<ApiListResponse<ProjectListItemDto>>`, `getProject(id): Promise<ProjectDto>`, `detectProject(path): Promise<ProjectDetectionDto>`, `importProject(path, accept): Promise<ProjectImportDto>`, `listActions(projectId): Promise<ProjectActionDto[]>`, `runAction(actionId): Promise<ProjectExecutionDto>`, `getExecution(executionId): Promise<ProjectExecutionDto>`, and `cancelExecution(executionId): Promise<ProjectExecutionDto>` unwrap the corresponding `{ data }` response.

- [ ] **Step 1: Write failing API client tests** for a first-call 401 followed by session creation and one successful retry, structured 400/403 error preservation, and no retry loop.
- [ ] **Step 2: Run `npx vitest run apps/web/test/api/client.test.ts`** and confirm the new tests fail because the client does not exist.
- [ ] **Step 3: Define response DTOs and add list action summaries.** Keep summaries to action ID/category/name; add a route test asserting an imported Run action appears in the list item.
- [ ] **Step 4: Implement `apiRequest<T>` and project query/mutation functions.** Use same-origin credentials, create a local session only after a 401, retry once, and throw typed errors for non-2xx responses.
- [ ] **Step 5: Add `QueryClientProvider` in `main.tsx`.** Set query retries to zero so API failures remain visible; use stable query keys from `projects.ts`.
- [ ] **Step 6: Run `npx vitest run apps/web/test/api/client.test.ts apps/server/test/projects/routes.test.ts` and `npm run typecheck`.** Expected: both test files pass and all workspaces typecheck.

## Task 2: Build the responsive project listing

**Files:**
- Modify: `apps/web/src/App.tsx`
- Create: `apps/web/src/screens/projects/ProjectsScreen.tsx`
- Create: `apps/web/src/screens/projects/projects.css`
- Modify: `apps/web/e2e/projects.spec.ts`

**Interfaces:**
- `ProjectsScreen` uses `ProjectListItemDto[]` and callbacks for navigation and start/stop.
- App-level active execution state is `Map<projectId, { actionId: string; executionId: string }>`; starting a second action for the same project is disabled until the current execution reaches a terminal state.

- [ ] **Step 1: Add Playwright tests** for empty and populated results, search/filter/sort/group controls, favorite/pin/archive mutations, and per-project Build/Run/Stop visibility.
- [ ] **Step 2: Run the focused Playwright project tests** and confirm they fail against the current placeholder page.
- [ ] **Step 3: Route `/projects` to `ProjectsScreen`.** Preserve the existing `AppShell`, pathname navigation, page heading, and theme/density behavior.
- [ ] **Step 4: Implement the desktop table and narrow-screen list.** Use a compact Ant Design table above 768 px and stacked project rows at or below 768 px; keep search, language, tag, status filters, sorting, and language grouping available.
- [ ] **Step 5: Add quick action controls.** Use action summaries from the list; show Build and Run where available, replace them with Stop for the project's active execution, and clear the control when polling reports a terminal state.
- [ ] **Step 6: Add loading, empty, and error states** using `LoadingState`, `EmptyState`, and `ErrorState`; add retry and an Import Project action.
- [ ] **Step 7: Run `npx playwright test --config apps/web/playwright.config.ts apps/web/e2e/projects.spec.ts`.** Expected: the listing scenarios pass with no horizontal overflow at 1280, 1024, 768, and 390 px.

## Task 3: Implement detection review, import, and project detail

**Files:**
- Modify: `apps/web/src/App.tsx`
- Create: `apps/web/src/screens/projects/ProjectImportScreen.tsx`
- Create: `apps/web/src/screens/projects/ProjectDetailScreen.tsx`
- Modify: `apps/web/src/screens/projects/projects.css`
- Modify: `apps/web/e2e/projects.spec.ts`

**Interfaces:**
- Import route: `/projects/import`; detail route: `/projects/:id`.
- Detection uses `POST /api/v1/projects/detect`; import uses `POST /api/v1/projects/import` with the exact selected suggestion IDs.
- Execution uses `POST /api/v1/actions/:actionId/run`, `GET /api/v1/executions/:executionId`, and `POST /api/v1/executions/:executionId/cancel`.
- Project deletion sends `{ "confirm": true }` only after a consequence-specific confirmation.

- [ ] **Step 1: Add Playwright tests** for read-only detect, selecting only accepted suggestions, zero-selection import, duplicate/conflict/unknown states, manual metadata-only creation, module/action details, run/output/stop, and delete confirmation with project files preserved.
- [ ] **Step 2: Run the focused Playwright project tests** and confirm they fail against the current placeholder page.
- [ ] **Step 3: Implement path detection and suggestion review.** Require an explicit detect action; do not import on path entry; show warnings and let users select suggestions individually.
- [ ] **Step 4: Implement import outcomes.** For `duplicate`, navigate to `/projects` with the path as search text; for `conflict`/`unknown`, offer a separate explicit metadata-only create flow with editable name and no actions.
- [ ] **Step 5: Implement project detail and execution controls.** Display project/modules/actions; poll only while running; retain the execution ID across in-app route changes; expose output and a Stop control for the matching execution.
- [ ] **Step 6: Implement record deletion confirmation.** Explain that the database record is removed but project files remain; require confirm and refresh the listing after success.
- [ ] **Step 7: Run focused Playwright tests and `npm run typecheck`.** Expected: the import/detail flows pass and no project file is changed or deleted.

## Task 4: Verify the full US1 journey and UX gate

**Files:**
- Create/modify: `apps/web/e2e/projects.spec.ts`
- Modify if required: `apps/web/playwright.config.ts`
- Create: `docs/ux-reviews/projects.md`
- Modify: `docs/STATUS.md`
- Modify: `specs/001-developer-workspace-portal/tasks.md`

- [ ] **Step 1: Add a real-server Playwright journey** using a temporary data directory and temporary supported project; measure the detect → review → import → run → stop → delete sequence against SC-001 (<60 seconds and ≤8 deliberate interactions).
- [ ] **Step 2: Run the journey** with Ubuntu system Chrome; verify files remain present and unmodified after deletion.
- [ ] **Step 3: Run axe and capture dark/light evidence** at 1280, 1024, 768, and 390 px; fail on critical or serious violations and unexpected runtime errors.
- [ ] **Step 4: Request the mandatory `ui-ux-owner` gate** against all eight criteria; address blocking findings before closing T019/T020.
- [ ] **Step 5: Record verified behavior and Ubuntu evidence** in `docs/ux-reviews/projects.md` and `docs/STATUS.md`; mark T019–T021 complete only after tests and UX gate pass.
- [ ] **Step 6: Run final validation:** `npm run typecheck`, `npm test -- --reporter=dot`, `npm run test:e2e -- --grep projects`, `npx eslint` on changed files, and `npx prettier --check` on changed files. Expected: all pass.

## Self-review

- **Spec coverage:** US1 listing/search/filter/sort/group/favorite/pin/archive is in Task 2; read-only detection, selective import, detail, action execution, stop, and safe deletion are in Task 3; SC-001, responsive behavior, accessibility, and UX gate are in Task 4.
- **Step scan:** Each task uses a failing test before implementation and has a focused verification command; the final task records evidence only after tests and the UX gate pass.
- **Type consistency:** The list DTO carries only action summaries; action details and execution responses use separate DTOs; active IDs remain app state and API methods consume the exact routes implemented in T018.
- **Review Focus:** All five identified failure modes map to tests in Tasks 1–3.
- **Proportion:** Four tasks separate shared API setup, listing, import/detail, and end-to-end acceptance without creating a new router or adding dependencies.
