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
| `listenedSeconds` | seconds while anyone in the room was listening (#236) | `listenClock` in `server/trial.ts`, every 15 s |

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
- **Skips:** `skipped` is always 0 now: the lean gate that skipped runs (#227) was removed (docs/lean-mode.md).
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

## Free trial (#236)

Anyone can start a room without signing up. Such a room is a **trial** room: `RoomState.tier` is `"trial"`.
It is set when the room is created (`POST /api/rooms`). A room is not a trial when its creator is signed in, or
when the server's `OVERHEAR_CREATE_TOKEN` was used (the server owner). `"paid"` is for the plans to come (Paddle,
#220, parked): nothing sets it yet. Rooms from before #236 have no tier.

Every room counts its listening time in `usage.listenedSeconds`. This is the time while anyone in it is listening,
not wall-clock time, so a room nobody is talking in doesn't burn it. The tag and the counters (`runs`, `builds`,
`changes`, characters, listening seconds) are there to measure what a trial room costs before the limits are chosen.

### Trial limits (off by default)

| Env | Default | Meaning |
|---|---|---|
| `OVERHEAR_TRIAL_LIMITS` | `off` | `on` applies the caps below to trial rooms; anything else only tags and counts |
| `OVERHEAR_TRIAL_LISTEN_MINUTES` | 30 | minutes of listening time per trial room |
| `OVERHEAR_TRIAL_BUILDS` | 1 | builds per trial room |
| `OVERHEAR_TRIAL_CHANGES` | 3 | "Change something…" requests per trial room |

The numbers must be whole and at least 1; anything else falls back to the default. While the caps apply,
`usage.trial` carries them. Once someone signed in is in a trial room, its caps go up a little (twice the listening,
one more build, three more changes) rather than going away, so "Sign in to keep going" gives a bit more in the same room.
That is someone who joined signed in, or a guest who signed in afterwards: the UI then calls `POST /api/rooms/:id/link`,
which links that person to the account and gives them the account's key.
The tag stays, for measuring. A room that isn't a trial is never limited by them.

When a cap is used up, the room keeps everything it made: transcript, notes, drawings and the built app.
- **Listening time:** everyone stops listening, and `usage.capped` is `"trial"`. Starting to listen and posting lines
  are refused (429), and the agents stop quietly, as at any cap.
- **Builds and changes:** a build or change past the cap is refused (429).

A refusal says `TRIAL_LIMIT_MESSAGE` ("Free trial limit reached. Sign in to keep going.") while nobody in the room is
signed in. Once someone is, the caps are already raised, so it says `TRIAL_LIMIT_SIGNED_IN_MESSAGE` instead.

Turn the limits on only on a server with sign-in configured (docs/accounts-signin.md). Without it, nobody can sign up
to get past them. Trial rooms should run in lean mode (#224) once it lands. That isn't wired yet.

### Site links

`GET /api/links` returns `SiteLinks`, the marketing site's pages for the app's footer and the trial line. No sign-in
is needed.

| Env | Default | Meaning |
|---|---|---|
| `OVERHEAR_SITE_URL` | unset | the marketing site; `terms`, `privacy` and `refund` are its `/terms`, `/privacy` and `/refund` (Paddle wants them on the checkout's domain) |
| `OVERHEAR_PRICING_URL` | the site's `/pricing` | the pricing page the trial line links to |

Only `http(s)` URLs are used. A link that isn't configured is left out, and the UI hides it.

## UI (Devin)

A small usage line for everyone (e.g. "12 of 300 runs · 2 of 20 builds · about 40k tokens"), and, for the host, a
way to lower the caps. When `usage.capped` is set, show the plain-words reason near Build and the agents strip,
with a link to Accounts.
Footer or menu: Terms, Privacy and Refund from `GET /api/links`, for whichever are set. When `usage.capped` is
`"trial"`, or a build or change returns 429 with `TRIAL_LIMIT_MESSAGE`, show that one line with a link to
`links.pricing`, and never hide what the room made.
