# REST Contract — Developer Workspace Portal

**Version:** v1  
**Baseline:** `docs/04-api-contract.md`. This contract summarizes the user-visible API surface for the feature; endpoint schemas and response examples remain defined in that document and domain contracts.

## Access and errors

- Base path: `/api/v1`.
- The service is local-only. Host-affecting endpoints require a local session; requests from untrusted origins or hosts are rejected.
- JSON request/response bodies use the documented shared error shape:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "A user-readable explanation",
    "details": {},
    "requestId": "request-id"
  }
}
```

- Validation, authorization, disallowed paths, missing records, conflicts, required confirmation, and internal failures have distinct error codes.
- Destructive operations require explicit confirmation and return a confirmation-required result when it is absent.
- Errors and logs must not contain secret values.

## Endpoint groups

| Group | Contract surface | Requirement coverage |
|---|---|---|
| Session and system | Create a local session; inspect health, system capabilities, and settings. | NFR-001–NFR-002 |
| Projects | List, create, inspect, update, archive, favorite, pin, detect, import, and manage modules. Detection returns suggestions only. | FR-001–FR-003 |
| Actions and executions | Manage action definitions; inspect previews; run, cancel, rerun, list, inspect queue/history, retrieve output, and download logs. | FR-004–FR-008 |
| Terminals | Create, rename, resize, close, and inspect terminal sessions; manage/detect terminal profiles. | FR-009–FR-010, FR-023 |
| Processes and ports | Inspect process trees/orphans and ports; check/suggest ports; release only managed processes unless the user explicitly acknowledges an unmanaged target. | FR-011–FR-013 |
| Git | Inspect status, history, branches, remotes, diffs, and perform documented Git operations with confirmations for destructive changes. | FR-014 |
| Environments | Manage profiles, variables, resolution, comparison, import/export, history, validation, and explicit secret reveal/audit. | FR-015–FR-016 |
| Workspaces | Manage groups/members/dependencies; inspect dependency graph; start, stop, restart, build, and test groups. | FR-017 |
| Workflows | Manage workflow definitions; inspect templates and runs; start/cancel a run and inspect node results. Script/action steps are local-only. | FR-018–FR-019 |
| Files and editors | Browse/search permitted paths, read/write supported files with backup, list backups, and open a validated path in an editor. | FR-021 |
| Events and notifications | List/read events and configure in-app/browser notification preferences. | FR-022 |
| Profiles | Manage and activate UI profiles; manage external editor definitions and settings. | FR-023 |
| Import/export/backup | Export/import selected configuration and create/list/restore validated snapshots. Exports omit secrets by default; restore is confirmed snapshot replacement. | FR-024–FR-026 |
| Analytics | Retrieve build duration, success rate, failure, and activity summaries for a selected period. | FR-020 |

## Pagination and safety expectations

- List operations support bounded pagination, query, filtering, and sorting where applicable.
- Mutation responses expose the resulting state or a typed error; they do not return success-shaped fallbacks.
- Project detection and import never overwrite existing project/action configuration without an explicit user choice.
- File operations accept only paths allowed by the local file guard.
- Process termination targets are verified against managed identity; unmanaged targets require explicit acknowledgement.
- Backup restore validates the full snapshot before replacement and preserves the previous state if the operation fails.
