# Contributing

Thanks for your interest in Developer Workspace Portal. Issues and pull requests are welcome; this document keeps them quick to review. Vietnamese and English are both fine in issues and PRs.

## Before you start

- **Small fix or docs change:** open a pull request directly.
- **New feature or behavior change:** open an issue first so the approach can be agreed. Design notes live in [docs/design/](docs/design/) and the product spec in [docs/01-product-spec.md](docs/01-product-spec.md).
- **New dependency:** please discuss it in the issue first. The project keeps its dependency list short on purpose.
- **Security problem:** do **not** open a public issue — see [SECURITY.md](SECURITY.md).

## Setup

Node.js ≥ 22 (22.13+ recommended), npm, Git.

```bash
git clone https://github.com/<you>/project-management.git
cd project-management
npm install
./start.sh --dev        # Vite dev server with HMR on http://127.0.0.1:5180/
```

Repository layout and responsibilities are described in the [README](README.md#architecture).

## Checks that must pass

Run from the repository root before pushing; CI runs the same on Ubuntu and Windows.

```bash
npm run typecheck                 # tsc --noEmit per package
npm run lint                      # ESLint + `check:i18n` ratchet
npm run format:check              # Prettier
npm test                          # Vitest
npm run build && npm run check:bundle
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e   # or install Chromium: npx playwright install --with-deps chromium
```

Notes:

- Use `tsc --noEmit -p <tsconfig>`; never `tsc -b` (it emits `.js`/`.d.ts` files into `src/`).
- E2E uses isolated ports (API `7806`, Vite `5186`) and a temp data directory. Do not run two e2e runs at once. On a loaded machine run specs in groups.
- Bug fix → add a regression test that fails without the fix. New behavior → add unit tests, and an e2e spec for user-visible flows (including an axe accessibility check in light and dark themes).

## Conventions

- **TypeScript strict**, ESM. Prettier config is in `.prettierrc.json` (single quotes, trailing commas, width 100).
- **i18n:** every user-visible string goes through the dictionaries in `apps/web/src/i18n/locales/{vi,en}`. Hard-coded text in JSX is an ESLint error and `check:i18n` must stay at 0. Add keys to both languages.
- **UI:** use the design system in `apps/web/src/design-system` (Page, Panel, ListView, TruncatedText, …) and theme tokens; no ad-hoc colors. Respect keyboard access and WCAG AA contrast.
- **Contracts first:** API shapes are zod schemas in `packages/contracts`; the server validates input at the boundary. Database changes are additive migrations in `packages/storage/src/migrations` with a rollback script.
- **Security-sensitive code** (`packages/host`, path guards, session/Origin checks, secrets) needs tests for the negative cases (traversal, symlinks, wrong Host/Origin, …).
- **Platform:** the code must run on Linux and Windows; guard Linux-only tests with `process.platform` (see [docs/13-ci-and-platform-notes.md](docs/13-ci-and-platform-notes.md)).

## Commits and pull requests

- Branch from `main`; never commit directly to `main`.
- [Conventional Commits](https://www.conventionalcommits.org/): `feat(web): …`, `fix(server): …`, `test(core): …`, `docs: …`, `ci: …`. Describe the _why_ in the body when it is not obvious.
- Keep a PR focused and reasonably small. Fill in the pull-request template: what changed, how it was verified, screenshots for UI changes.
- CI must be green. A maintainer reviews and merges; the owners are listed in [.github/CODEOWNERS](.github/CODEOWNERS).
- Update [CHANGELOG.md](CHANGELOG.md) under **Unreleased** for user-visible changes.

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
