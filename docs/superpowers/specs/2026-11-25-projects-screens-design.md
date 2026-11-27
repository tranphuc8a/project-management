# Projects Screens — Design

**Date:** 2026-11-25  
**Status:** Approved by the user

## Intent

Implement the Projects listing, project detection/import review, and project detail run/stop journey in the existing Developer Workspace Portal. The goal is to let a developer find or import a local project, choose which detected actions to save, then run and stop an accepted action without modifying project files.

## Goals

- Make project search, filters, sorting, grouping, favorite, pin, and archive available from `/projects`.
- Keep Build/Run/Stop reachable from the listing with no more than one deliberate action for each.
- Make detection read-only until the user confirms import and selected suggestions.
- Show project actions, current execution state, output, and stop control on project detail.
- Provide loading, empty, error, success, and confirmation feedback using the established design system.
- Work at 1280, 1024, and 768 px, in both themes and densities, with keyboard and assistive-technology support.

## Non-goals

- Durable execution history, concurrent scheduling, environment profiles, port preflight, or realtime output streaming; these belong to later stories.
- Opening arbitrary folders through browser APIs; the import flow accepts an absolute local path.
- Changing the app shell, design tokens, or the accepted Ant Design 6 design-system decisions.

## Approaches considered

1. **Responsive table/list — selected by the user.** Use a compact searchable table on wide screens and a stacked project list at narrow widths. Keep import review in a focused dialog/step flow and project details on their own route. This preserves project density and task-first controls while adapting to narrow screens.
2. **Card grid.** Use project cards at every width, with prominent per-project controls. This is visually scannable but consumes more space and makes sorting/grouping less efficient for developers with many projects.
3. **Split master-detail view.** Keep a project list beside its selected detail/actions. This can reduce navigation on wide screens but creates extra state and a difficult responsive transition on narrow screens.

## Proposed experience

- `/projects` presents the page heading, an Import Project action, search and filter controls, grouping/sort controls, then the responsive project collection. Each project exposes its stack, path, tags, favorite/pin/archive state, and available accepted actions. One primary action is available directly in the collection; remaining actions are reachable from project detail.
- `/projects/import` asks for a local path, shows detector status and suggested project details, and lets the user explicitly select suggestions before import. Detection alone must not write database records or project files. Duplicate/conflicting/unknown states remain actionable and explain why import cannot proceed.
- `/projects/:id` shows project metadata, modules, accepted actions, and a compact execution-output region. Run starts the selected action; Stop targets only its returned execution ID. Deleting a project record requires a consequence-specific confirmation and never removes local files.
- The frontend uses same-origin `/api/v1` requests and the existing local-session cookie. TanStack Query handles loading, mutations, refresh, and bounded polling of the basic execution endpoint while an action is active.
- All components use Ant Design 6 and existing DWP tokens/state components. No custom visual language or new UI dependency is introduced.

## Import and execution decisions

- The portal backend and projects share the same local filesystem; absolute-path detection and import are valid for this local-only product.
- Detection states follow the existing detector: `duplicate` means the canonical path is already registered; `conflict` means multiple supported source stacks were found; `unknown` means no supported stack was found. None of these states may be auto-imported with guessed actions.
- A duplicate result directs the user back to the existing project using its path as the listing search. For conflict or unknown, the user may explicitly create a project record with an editable name and no actions; this uses the existing project-create API and does not pretend suggestions were accepted.
- The project and basic execution APIs required by this UI slice are implemented. Execution data remains in memory and is not durable across backend restart.
- Until the execution story adds scheduling/history, allow at most one active action per project in the UI. Show Stop for its execution and disable another start until it finishes or is cancelled. This is a builder call, not a product-wide concurrency limit.

## Constraints and safety

- The backend rejects invalid paths and restricts project working directories and child-process environment variables.
- Import saves only explicitly accepted suggestions. Project files are never modified by detection, import, or record deletion.
- Execution state/output is currently in memory; the UI must not imply that history survives a server restart.
- The existing shell owns route navigation, keyboard shortcuts, responsive breakpoints, theme, density, and global status presentation.

## Acceptance evidence

- Focused component/API tests cover filtering, empty/error/loading states, import selection, action run/stop, and confirmed record deletion.
- A real-server Playwright journey verifies detect → review → import → run → stop → delete-record-with-files-preserved.
- UX gate evidence includes dark/light screenshots, axe results, and scores for all eight criteria in `docs/08-ux-governance.md`.

## Builder calls

- Exact breakpoints within the shell's 1280/1024/768 review widths.
- Table columns, mobile list density, and which accepted action is primary when a project has several actions.
- Polling cadence and presentation details for the existing basic execution endpoint.
