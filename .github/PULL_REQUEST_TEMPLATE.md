## What and why

<!-- What does this change, and why? Link the issue: Fixes #123 -->

## How it was verified

- [ ] `npm run typecheck`
- [ ] `npm run lint` (includes the i18n ratchet)
- [ ] `npm test`
- [ ] `npm run build && npm run check:bundle` (web changes)
- [ ] Playwright e2e for user-visible changes (light and dark, axe clean)

## Checklist

- [ ] New user-visible text is in both `vi` and `en` dictionaries
- [ ] Tests added or updated (regression test for a bug fix)
- [ ] Docs / `CHANGELOG.md` updated if behavior changed
- [ ] No new dependency, or it was agreed in the issue
- [ ] Works on Linux and Windows (or the limitation is documented)

## Screenshots

<!-- UI changes: before / after, light and dark, narrow viewport -->
