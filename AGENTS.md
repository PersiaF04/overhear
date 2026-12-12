# Working agreement (overhear)

Hack for the Orchestra hackathon (Stacksquare, London, 12 Dec 2026). Code freeze 18:15.

- Build exactly what BRIEF.md asks; never quietly downgrade an approach. Keep implementation simple (KISS), SOLID/DRY, files under ~400 lines.
- `src/shared/contract.ts` is the contract between server and UI. Change it only in its own PR, before code that uses the change.
- Ownership: **server/** and `src/shared/` = Claude lanes. **src/** UI (everything else under src/) = Devin lanes. One lane per hot file.
- Tests with every change (`npm test`, node:test for server, run only the files you change). CI must be green.
- Small PRs: 50-150 changed lines, never over 200 (generated files don't count). Conventional Commits.
- No secrets in git. External calls (speech, Claude) need a replay/fallback path so the demo works offline.
- Keep README and docs/architecture/architecture.yaml up to date in the same PR as any new box or arrow.
