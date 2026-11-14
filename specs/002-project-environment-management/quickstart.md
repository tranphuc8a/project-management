# Phase 2 Quickstart & Validation Guide

## Prerequisites

Same as Phase 1 (`specs/001-foundation-design-system/quickstart.md`) — Node.js ≥22.5, backend and
frontend `npm install` already done, both dev servers run the same way.

## Validation scenarios

Each maps to a spec.md Success Criterion; see `contracts/` for exact request/response shapes.

1. **Full project CRUD round-trip (SC-001)**: create a project with every field populated via the
   UI, restart both processes, confirm every field (including tags) reads back unchanged; edit one
   field and confirm only that field changed; delete the project (confirming the prompt) and
   confirm it's gone from the list and `GET /api/projects` no longer includes it.
2. **Duplicate name rejected (FR-002)**: create a second project named identically to an existing
   one; confirm the UI surfaces the `409` rather than creating a duplicate.
3. **Import across all seven ecosystems (SC-002)**: prepare one minimal sample directory per
   ecosystem (a `pom.xml`, a `.csproj`, a `package.json` with a `react` dependency, a
   `pyproject.toml`, a `go.mod`, a `Cargo.toml`, a `Dockerfile`) and run `POST /api/import/detect`
   against each; confirm the expected single candidate comes back for each, and that a directory
   with both a `pom.xml` and a `package.json` returns both as separate candidates (FR-007).
4. **Git detection (FR-008)**: run detection against a directory with a real `.git` folder on a
   non-`main` branch with an `origin` remote configured; confirm the returned branch/remote match
   `git branch --show-current` / `git remote get-url origin` run manually for comparison (manual
   comparison only — the app itself never shells out to `git`, per research.md).
5. **Precedence resolution (SC-003)**: on one project, set a project-default variable `KEY=a`, a
   profile variable `KEY=b` on the active profile, then call `GET .../resolve?overrides={"KEY":"c"}`;
   confirm the effective value is `c` with `source: "override"`; remove the override param and
   confirm it falls to `b`/`profile`; delete the profile variable and confirm it falls to
   `a`/`project`.
6. **Profile switch leaves data untouched (SC-004)**: create two profiles with different variable
   sets, switch the active profile back and forth 5 times via `POST .../active`, and diff each
   profile's `GET .../variables` output against its original values after each switch.
7. **Secret masking (SC-005)**: mark a variable `isSecret: true`; confirm `GET .../variables` and
   `GET .../resolve` both return a masked value by default, `?reveal=true` returns the real value,
   and `GET .../variables/export` (an explicit export action) returns the real value in the `.env`
   text.
8. **Cascade delete (SC-006)**: create a project with two environment profiles (with variables) and
   one terminal profile associated with it; delete the project; inspect the SQLite file directly
   (e.g. via a throwaway script using `node:sqlite`) to confirm zero rows remain in
   `environment_profiles`, `environment_variables`, and `terminal_profiles` for that project's
   former ID.
9. **Missing working directory flagged (SC-007)**: create a project pointing at a real directory,
   then rename or delete that directory outside the app; reload the project list and confirm
   `workingDirectoryMissing: true` is shown visibly, without any other part of the app failing.
10. **Terminal profile shell-availability flag (US4)**: create one terminal profile naming a shell
    installed on the current machine and one naming a shell that is not; confirm `shellAvailable`
    is `true`/`false` respectively and that both profiles save successfully either way.
11. **Settings persistence (US5)**: in Settings, pick a default terminal profile, restart the
    application, and confirm the selection is still shown.

## Automated coverage

- Backend unit tests: one fixture directory per ecosystem detector (asserting the exact candidate
  shape), the `.env` parser/serializer round-trip, and the precedence-resolution function in
  isolation (no HTTP layer).
- Backend integration tests: project CRUD + duplicate-name conflict; cascade delete verified by
  querying the tables directly after a `DELETE`; environment profile/variable CRUD including the
  "deleting the active profile clears the project's active pointer" edge case; `.env` import
  conflict detection; terminal profile CRUD including the unavailable-shell flag.
- Frontend unit tests: effective-variable-with-source rendering, `.env` import conflict-resolution
  UI state.
- One added Playwright scenario: import a sample project, confirm/edit its detected fields, create
  an environment profile with a variable, and see it reflected in the resolve preview — the
  end-to-end "import → manage" flow this phase exists to deliver.

Full test-to-requirement mapping is produced in `tasks.md` by `/speckit-tasks`, not duplicated
here.
