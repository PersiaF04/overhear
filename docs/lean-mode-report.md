# Lean mode report (#226)

**Pending: no real run yet.** This file is written by `scripts/compare-engines.ts` (docs/lean-mode.md, "Measuring
both modes"). The first real report needs a server on the Anthropic API with a key:

```sh
OVERHEAR_MODEL=api ANTHROPIC_API_KEY=... npm run server
node scripts/compare-engines.ts http://localhost:8787
```

Commit the report it writes here, together with `docs/lean-mode-report/*.svg`, and link it from #223.
