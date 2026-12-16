# CI (#234)

Every PR and every push to `main` runs `.github/workflows/ci.yml`. All of it runs on a **private repo with GitHub Free**: no GitHub secret scanning, CodeQL or other paid add-on. Every tool is commercial-safe (no GPL/AGPL/LGPL engine, no non-commercial licence).

## Checks

| Job | What it checks | Why | When it fails |
| --- | --- | --- | --- |
| `changes` | Whether the PR touches anything outside `docs/` and `*.md` | Docs-only PRs skip the slow jobs (they show as skipped, which counts as passed) | Never on its own |
| `ci` | `npm run build`, then the unit tests (`npm test`'s files) with `--experimental-test-coverage`, failing if line coverage drops more than 1 point below `ci/coverage-floor.txt` | The code compiles, the tests pass, and new code comes with tests | A failing test: run it with `node --test path/to/file.test.ts`. `line coverage does not meet threshold`: add tests for the code you added. When coverage goes up, raise the floor in the same PR. No 100% target. Node counts only the files the tests load |
| `e2e` (slow) | Playwright smoke test on desktop and iPhone | The real server and UI work end to end | Download the `playwright-traces` artifact and open it with `npx playwright show-trace` |
| `lint` | `npm run lint` (oxlint, MIT) and `ruff check voice` (ruff, MIT; rules in `voice/ruff.toml`) | Catch likely bugs before review. oxlint's `correctness` rules (code that is certainly wrong, such as `debugger`) are errors (`.oxlintrc.json`); the rest are warnings | Errors are annotated on the PR's Files tab. Fix them, or for a deliberate exception add an inline `// oxlint-disable-next-line <rule>` or `# noqa: <rule>` with the reason. `ruff check voice --fix` fixes the safe ones. Warnings don't fail |
| `lint`, code scanning steps | `npm run lint:security`: ESLint with `eslint-plugin-security` (Apache-2.0) over `server/` (`eslint.config.js`). `bandit -ll` (Apache-2.0) over `voice/`. These replace CodeQL, which is paid on private repos; Semgrep is out (LGPL engine, rules restricted for commercial use) | The server writes files and runs commands (builds, `claude`, `gh`) | ESLint errors (child process with a non-literal command, `eval`, non-literal `require`, timing-unsafe compares, ...) must be fixed. Its warnings (dynamic keys, non-literal file paths, regexes) are heuristics shown on the PR for the reviewer. Bandit: fix it, or if it's safe add `# nosec <id>` on the line and the reason on the line above |
| `deps` (slow) | Licences of production npm deps (`license-checker-rseidelsohn`, BSD-3) and the resolved `voice/requirements*.txt` (`pip-licenses`, MIT), checked by `ci/licences.ts` against `ci/licences.json` | Overhear is sold: a GPL, AGPL, LGPL, SSPL or non-commercial dependency, or one with no clear licence, can't ship | The error names the package and licence. Replace the package. If its licence is really commercial-safe (read it), add it to `allow`, or the package to `exceptions` with a reason, in a reviewed PR |
| `deps` (slow), audit steps | `npm audit --omit=dev --audit-level=high` and `pip-audit` (Apache-2.0) over the installed voice requirements | A known-vulnerable dependency in production | Update the package (`npm update <pkg>`, or raise the pin in `voice/requirements*.txt`). If the fix is in a transitive dependency the parent hasn't picked up, add an `overrides` entry in `package.json` (see below). If there's no fix and the advisory doesn't apply, ignore that advisory id in a reviewed PR (`pip-audit --ignore-vuln <id>`) with the reason here |
| `secrets` | gitleaks (binary, MIT; checksum-pinned in `ci/gitleaks-install.sh`) over the commits the PR or push adds. `Secrets (weekly full history)` scans every commit on every branch on Mondays and on demand | The server holds Anthropic, ElevenLabs, Vercel and GitHub keys, and a private repo on GitHub Free has no secret scanning or push protection | **Rotate the key first**: once pushed, it's leaked even if the commit is removed. Then drop it from the branch's history (`git rebase -i`, or `git filter-repo` on `main`) and load it from `.env`. A false positive (test fixture): add its fingerprint from the log to `.gitleaksignore` with a comment |
| `docker` (slow) | Builds the `Dockerfile`, scans it with Trivy (binary, Apache-2.0; checksum-pinned in `ci/trivy-install.sh`) for HIGH or CRITICAL CVEs that have a fix, then runs it with `OVERHEAR_MODEL=api` and no key and waits for `GET /api/health` | A broken image or a fixable vulnerable package would otherwise only show up at deploy time | Build error: run `docker build .` locally. Trivy: the table names the package and fixed version. The image runs `apt-get upgrade` and has npm removed after install (its bundled packages carried 35 HIGH/CRITICAL on the first run), so a fresh build picks up Debian fixes. Bump the npm package for a `node-pkg` finding. A fix that isn't released yet doesn't fail (`--ignore-unfixed`). Health: the log ends with `docker logs` from the container |
| `voice` | `python -m unittest discover voice` | The voice front end's tests pass | Run the same command locally |

Licence notes: `OFL-1.1` is allowed for the bundled Geist font (it may be embedded in commercial software; only selling the font by itself is restricted). `MPL-2.0` (file-level copyleft) is not on the list: `dompurify` passes on its `Apache-2.0` option, and `certifi` and `tqdm` are reviewed exceptions (used unmodified). Neo4j server is reached over the network and isn't a dependency.

npm `overrides` (in `package.json`), each forcing a patched transitive version that its parent pins: `lodash-es` ^4.18.1 (prototype pollution, GHSA-r5fr-rjxr-66jc, GHSA-xxjr-mmjv-4gpg; reached through Excalidraw's mermaid import), `nanoid` ^3.3.20 for Excalidraw (pinned 3.3.3) and ^5.1.16 for `@excalidraw/mermaid-to-excalidraw` (pinned 4.0.2; same `nanoid()` API). Drop each once Excalidraw ships the fix itself. `katex` (via mermaid) has a low advisory with no non-breaking fix; the gate is high and above. On the Python side, `voice/requirements-speakers.txt` sets `setuptools>=84.1`, because the CPU torch index ships setuptools 78.1.0, which has known advisories. `torch` itself is skipped by pip-audit when the CPU index is ahead of PyPI ("not found on PyPI"): check its release notes when you bump it.

Code scanning on `main`: ESLint found 0 errors and 98 warnings (48 dynamic keys, 36 file paths, 13 regexes, 1 escaped `RegExp`). The 13 regexes were reviewed: each is anchored, bounded or has disjoint alternatives, so none can backtrack badly. Bandit found 4 medium `urlopen` (B310) calls, on the operator's own room server URL or the fixed ElevenLabs https URL, each marked `# nosec B310` with its reason, and 6 low (subprocess with argument lists, one `try/except/pass`), which are below the gate.

## Pre-commit secret check (every laptop)

A private repo has no push protection, so catch a key before it leaves the laptop:

1. Install gitleaks: `brew install gitleaks`, `winget install gitleaks.gitleaks`, or the binary from its releases page.
2. From the repo root: `cp ci/pre-commit .git/hooks/pre-commit` (on macOS/Linux also `chmod +x .git/hooks/pre-commit`).

Each commit now scans the staged changes and is refused if a secret is found. Without gitleaks installed the hook warns and lets the commit through; CI still checks.

## Hardening

- Each workflow starts with `permissions: contents: read`. A job that needs more widens it for itself.
- Every action is pinned to a full commit SHA, with the version in a comment. Dependabot (`.github/dependabot.yml`) bumps both every week.
- A new push to a PR cancels the run still going for the old one. `main` runs every push.
- Dependabot opens weekly grouped PRs (minor and patch updates together) for npm, the voice pip requirements and the GitHub Actions. Majors come as separate PRs.

## Not yet

- **Lean mode in CI (item 8 of #234):** once #224 (`OVERHEAR_ENGINE`) merges, run `npm test` and the offline replay demo under both `OVERHEAR_ENGINE=ai` and `OVERHEAR_ENGINE=lean` (a job matrix).

## Owner steps (repo settings, not done by CI)

1. **Branch protection on `main`** (item 11). Turn on: every job above required, at least 1 approving review, no direct pushes, no force pushes, and branches up to date before merging. On a **private** repo this needs **GitHub Pro** (personal owner) or **Team** (organisation). On GitHub Free a private repo can't enforce it, so the rules are a team agreement only.
   **Decision (owner):** _not yet made. Choose "upgrade to Pro/Team and enforce" or "stay on Free; rules are an unenforced agreement", and record it here with the date._
2. **Actions minutes** (item 12). Private repos on GitHub Free get 2,000 Linux minutes a month, and each job is rounded up to the minute. Measured on #267 (each job rounded up to the minute):

   | Run | Jobs | Billed minutes |
   | --- | --- | --- |
   | PR touching code, or a push to `main` | changes, ci, lint, secrets, voice, deps, e2e (1 each), docker (2) | **9** |
   | Docs-only PR (`docs/`, `*.md`) | changes, ci, lint, secrets, voice (deps, e2e and docker skip) | **5** |
   | Weekly full-history gitleaks | 1 job | **1** (about 4-5 a month) |

   So 2,000 minutes cover about 220 code runs a month, and every push to a PR is a run. If that gets tight, the first savings are to cancel stale runs (already on) and to fold `voice` into `lint`.
3. **Prove it on the private repo** (item "Done when"). None of these checks uses a paid GitHub feature: they're plain binaries and CLIs on the runner, plus Dependabot, which is free on private repos. After the repo goes private, open any PR and check that every job runs. Record the date here.
