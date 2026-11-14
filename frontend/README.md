# Developer Workspace Portal — Frontend (Phase 1)

React 18 + TypeScript + Vite. Proxies `/api` and `/ws` to the backend on `127.0.0.1:4317`.

## Setup

```bash
npm install
```

## Run

```bash
npm run dev     # start the backend first (see ../backend/README.md)
```

## Test

```bash
npm test        # Vitest unit tests
npm run test:e2e  # Playwright smoke test (starts its own dev server)
```

## What's here (Phase 1 scope)

- `src/design-system/` — design tokens (Tailwind theme) + Button/Input/Badge/Dialog/Table
  primitives, the single consistent component set every later module reuses (Constitution VII).
- `src/shell/` — AppShell, Sidebar, Header, BottomPanel, StatusBar.
- `src/modules/manifest.ts` — the 11 sidebar destinations, each rendering `PlaceholderScreen`
  until its own implementation phase.
- `src/state/` — Zustand stores for shell preferences (persisted via the backend) and WebSocket
  connection state.

See `../specs/001-foundation-design-system/` for the full spec, plan, and contracts.
