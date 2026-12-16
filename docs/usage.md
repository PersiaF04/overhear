# Usage counters and cost caps (#120)

Every room counts what it spends on the model, and stops at a cap, so one public room can't run up the server
owner's Anthropic bill. `RoomState.usage` (`RoomUsage` in `src/shared/contract.ts`) carries the counters and caps.

## What is counted

| Field | Counts | Where |
|---|---|---|
| `runs` | every model call: agent turns, builds, changes, repo mapping | the shared limiter `run` in `server/index.ts` (by `input.roomId`) |
| `builds` | "Build it" presses that started | the build route |
| `changes` | "Change something…" requests that started applying | the steering route |
| `inputChars`, `outputChars` | characters sent to and returned by the model | the limiter |

Characters stand in for tokens: the CLI doesn't report tokens on every path, and about 4 characters make a token,
so `inputChars / 4` is a fair estimate for a usage view. They are not a bill.

## Per agent, mode and model (#226)

`usage.byAgent` splits the same spend into `UsageLine`s, one per caller, mode (`engine`) and model, so lean and full
mode can be compared (docs/lean-mode.md). It is part of `GET /api/rooms/:id`, so a script can read it.

- **Caller (`agent`):** the agent id the coordinator puts on each turn (`RunInput.agentId`: `scribe`, `sketcher`,
  `architect`), else the call's `purpose`: `build`, `edit`, `recap` or `repo` (mapping an added repo).
- **Model and tokens:** on the API path (`OVERHEAR_MODEL=api`), the model id and the input, output, cache read and
  cache write tokens the API reported (`RunInput.onUsage`), so a Haiku call is never priced as Sonnet. The claude CLI
  reports none: its lines have no `model` and 0 tokens, and only the characters count.
- **Skips:** `skipped` counts the lean gate's skipped runs (#227) on the agent's line, with no model.
- A call that failed with nothing billed (a timeout, no key) counts in `runs` but on no line; one the API billed and
  then refused or cut off is on its line.

## Caps

| Env | Default | Meaning |
|---|---|---|
| `OVERHEAR_MAX_RUNS_PER_ROOM` | 300 | model calls per room on the server's own claude login |
| `OVERHEAR_MAX_BUILDS_PER_ROOM` | 20 | builds per room on the server's own login (changes count as runs) |
| `OVERHEAR_OWN_KEY_MULTIPLIER` | 10 | a room that connected its own Anthropic key (#52) may go this many times higher |

- `usage.limits` is what applies to the room now: the server max, or the own-key max while the room's own
  Anthropic key is connected, unless the host set something lower.
- **The host may lower** a cap: `POST /api/rooms/:id/limits { participantId, runs?, builds? }` (host only, with the
  host's join key). Asking for more than the max is refused with a plain-words 400; the host's own key raises the max.
- **When a cap is hit**, `usage.capped` says which. Builds and changes are refused with a 429 in plain words, e.g.
  "This room has used its 20 builds. The host can connect their own Anthropic key in Accounts to keep going."
  The agents stop quietly (no error in the room); the transcript and notes keep working.
- Counters live with the room and reset only when the room ends.

## UI (Devin)

A small usage line for everyone (e.g. "12 of 300 runs · 2 of 20 builds · about 40k tokens"), and, for the host, a
way to lower the caps. When `usage.capped` is set, show the plain-words reason near Build and the agents strip,
with a link to Accounts.
