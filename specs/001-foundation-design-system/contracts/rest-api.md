# Phase 1 REST API Contract

Base URL: `http://127.0.0.1:<port>/api` (backend binds loopback only, per Constitution I/V).
All responses are JSON. No authentication in this phase (single local user, loopback-only, per
spec.md Assumptions) — do not reuse this as precedent for any future network-exposed endpoint
without first satisfying Constitution V's authN/authZ requirement.

## `GET /api/config`

Returns the current persisted shell configuration, creating defaults first if this is a true
first run (FR-009).

**Response `200`**:
```json
{
  "sidebarCollapsed": false,
  "bottomPanelSize": 240,
  "updatedAt": "2026-11-14T09:00:00.000Z"
}
```

## `PUT /api/config`

Partially updates shell configuration. Only fields present in the body are changed.

**Request body** (all fields optional, at least one required):
```json
{
  "sidebarCollapsed": true,
  "bottomPanelSize": 320
}
```

**Response `200`**: the full updated configuration, same shape as `GET /api/config`.

**Response `400`**: `{ "error": "bottomPanelSize must be a non-negative integer" }` — validation
failure (e.g., negative size). The stored configuration is left unchanged.

## `GET /api/system/info`

Reports host platform information surfaced in the status bar and settings, sourced from the host
abstraction layer's `ShellDetector` (Constitution III) — never read ad hoc from `process.platform`
outside that layer.

**Response `200`**:
```json
{
  "platform": "windows",
  "appVersion": "0.1.0"
}
```
`platform` is one of `"windows" | "linux"` in this phase (macOS adapter not implemented yet, per
plan.md Technical Context).
