# Lean mode

Lean mode is a toggle, not a replacement (#223). Each room runs one of two pipelines:

- `ai` (the default) is today's pipeline. The Scribe, Sketcher and Architect run on Claude, and so do builds and the recap.
- `lean` hands the work that doesn't need a frontier model to deterministic engines and cheaper models.

Running the same conversation through both modes lets us compare cost and quality before we decide anything.

## Status

The switch (#224), the gate (#227), the lean Architect (#228), the lean Sketcher (#229), template screens (#230) cheaper models with prompt caching and the template recap (#231) are in. Everything else in a lean room still runs today's pipeline. The rest arrives in #232-#233: local speech. #226 measures the two modes side by side (below).

## Choosing the mode

- **Server default:** `OVERHEAR_ENGINE=lean` makes rooms that haven't chosen run lean. Unset, or any other value, means `ai`.
- **Per room (the host):** `POST /api/rooms/:id/engine { participantId, engine: "ai" | "lean" }` returns 204. A non-host gets 403, and any other value gets 400. The room's setting overrides the server default and shows as `RoomState.engine`. If it's absent, the room follows the server default.
- **Replay:** `POST /api/rooms/:id/replay { script: "demo", engine: "lean", participantId }` sets the room's engine (host only), then plays the demo. That runs one conversation through either mode.

## Gate

In a lean room, the Sketcher and the Architect run only when there's something to draw (#227). Before a batch run (3 new lines, or 8 s of quiet), each one checks the lines said since its own last run against its word list in `server/agents/gate.ts`:

- **Sketcher:** UI words, such as screen, page, button, login, dashboard, list, form, mobile, tab, card and onboarding.
- **Architect:** system words, such as API, backend, database, queue, service, flow, step, webhook, auth, then and after.

Words match whole, in any case, with an optional plural "s", so "tab" doesn't match "tablet". If nothing matches, the run is skipped: no model call, and the chip never says "thinking". It keeps what it showed before, which is "listening" until the agent's first run.

- A directive ("Helper, ...") and a nudge ("run the agents now") always run.
- The Scribe is never gated.
- In `ai` mode, nothing is gated.

Skips are counted on each agent's line in `RoomState.usage.byAgent` (`skipped`, docs/usage.md) so the comparison (#226) can show what the gate saves. To widen or narrow the gate, edit the word lists.

## Lean Architect

In a lean room, the Architect doesn't write Excalidraw coordinates (#228). It replies with a graph:

`{"revises"?, "kind": "architecture" | "flow", "title", "summary", "basedOn", "nodes": [{"id", "label", "shape"?}], "edges": [{"from", "to", "label"?}]}`

The server lays the graph out with [dagre](https://github.com/dagrejs/dagre) (MIT) in `server/agents/graphLayout.ts`:

- **Direction and size:** nodes run left to right in layers, and each box is sized from its label.
- **Shapes:** `box` (the default) becomes a rectangle, `decision` a diamond, and `db` and `actor` an ellipse.
- **Arrows:** each arrow is bound to its two nodes, and an edge label goes in the arrow's `label.text`.
- **Fitting:** a graph wider than 900 px wraps into rows of whole layers. If it's still too big, everything shrinks evenly, so nothing overlaps and the drawing stays inside the 900x600 box.
- **Dropped:** edges to unknown nodes, self-loops, duplicate node ids and every node after the 12th.

The output is the same skeleton elements as in full mode, so placement, approval, revisions and the UI don't change. To revise a drawing, the Architect gets its approved drawings back as graphs (`graphFromElements`), not coordinates. A reply that isn't a usable graph (no title, or fewer than 2 nodes) is retried once, like any other reply.

## Lean Sketcher

In a lean room, the Sketcher doesn't write coordinates either (#229). It replies with a component tree:

`{"revises"?, "title", "summary", "basedOn", "device": "mobile" | "desktop", "components": [{"type", "label"?, "items"?}]}`

The types are `header`, `nav`, `tabs`, `search`, `input`, `button`, `list`, `card`, `image`, `text`, `chart` and `bottomNav`. The wireframe engine in `server/agents/wireframe.ts` draws them with no library:

- **Frame:** a mobile frame is 375x667 and a desktop frame 900x600. Either one is scaled into the 900x600 box.
- **Stacking:** components go top to bottom inside the frame, each with a fixed height, with 16 px of padding and 12 px between them.
- **Items:** a `list`'s items become rows under its label. The items of `tabs`, `nav` and `bottomNav` become cells side by side, and the first tab is shaded as the selected one. A `card` shows its label and items as lines, and a `chart` is a bar per item on an axis.
- **Labels:** labels are text in their boxes.
- **Fitting:** "below the fold is dropped." There are at most 12 components and 6 items each, and a `bottomNav` is pinned to the bottom of the frame. The first component that would pass the bottom is dropped, along with everything after it. So nothing overlaps, and the drawing stays inside the box.
- **Dropped:** unknown types, and items that aren't text.

There's one draw function per type, in the `DRAW` table. To add a type, add it to `COMPONENT_TYPES` and give it a function. To revise a drawing, the Sketcher gets its approved drawings back as component trees (`screenFromElements`, from each component's `customData`), not coordinates. A reply with no title, or with fewer than 2 known components, is retried once. Template screens (below) reuse `wireframe(screen)` and the `Screen` type, with no model call.

## Templates

Teams keep describing the same few screens, so in a lean room the Sketcher draws those from a template with no model call (#230). `server/agents/templates.ts` has seven: Sign in, Onboarding, Feed, Details, Dashboard, Settings and Checkout. Each one is a `Screen`, drawn by `wireframe()`.

- **Asking:** a line asks for a template with one of its names followed by screen, page, view or form ("login page", "the settings screen"), or with one of its phrases ("sign in with email", "news feed", "shopping cart"). A name on its own ("login", "checkout") is often backend talk, so it isn't enough.
- **Only when clear:** a template is used only when the new lines ask for exactly one of them and none of them mention a screen's parts (button, field, tab, card, chart, ...). Two screens, detail talk and anything else go to the model as usual.
- **Never for a directive or a revision:** a "Helper, ..." instruction always goes to the model. So does a screen the Sketcher already has, as a drawing or a pending card with a title that names it, because changing it is a revision.
- **The card:** the title is the screen ("Sign in"), `basedOn` is the lines that asked, and the summary starts "From template:" so reviewers can judge it fairly. It's placed, approved and revised like any other drawing.
- **Details:** the sign-in template adds a "Continue with ..." button for each provider named (Google, Apple, GitHub, Facebook, Microsoft). The other templates are fixed.

So "We need a login screen with email and Google" gives a Sign in card with a Google button, and makes no model call. To add a template, add a `Template` to `TEMPLATES`. Its title must contain one of its names, so a later ask about it is treated as a revision.

## Models and caching

A lean room runs each call on the smallest model that does the job well (#231). On the API path (`requestParams` in `server/agents/runApi.ts`):

- **Agents:** the Scribe, Sketcher and Architect run on `claude-haiku-5-5`. `OVERHEAR_LEAN_AGENT_MODEL_ID` changes that model. `OVERHEAR_AGENT_MODEL_ID` applies only to full mode, so the two modes can be compared.
- **Edits:** a change to a built app ("make it dark", `purpose: "edit"` in `server/build/steer.ts`) runs on `claude-sonnet-5-5`.
- **First builds:** these don't change (`OVERHEAR_MODEL_ID`, Opus by default), because the first build carries most of the visible quality.
- **Caching:** lean agent calls send the system prompt as one text block with `cache_control: {type: "ephemeral"}`. The prompt is the same on every turn, so later turns read it from the cache (5 minutes). Full mode sends a plain string, as before.
- **Usage:** every API call reports its model, input and output tokens, and cache read and write tokens to `RunInput.onUsage`. `usage.wrap` records them on the call's line in `RoomState.usage.byAgent` (#226, docs/usage.md).

**Recap:** the recap's summary is a template, "Decided: … Next: … Still open: …", made from the first three decisions, todos and open questions, with no model call (`templateSummary` in `server/recap/recap.ts`, docs/recap.md).

The CLI path (`claude -p`) runs lean agent turns with `--model haiku` and everything else with `--model sonnet`, as before. It doesn't report usage.

## Measuring both modes

`scripts/compare-engines.ts` runs the demo conversation once per mode, each in a fresh room, and writes
[lean-mode-report.md](lean-mode-report.md) with SVGs in `docs/lean-mode-report/` (#226):

```sh
OVERHEAR_MODEL=api ANTHROPIC_API_KEY=... npm run server        # real numbers need the API path
node scripts/compare-engines.ts http://localhost:8787          # live, about 3 minutes per mode
node scripts/compare-engines.ts http://localhost:8787 --source replay   # offline check, no model calls
```

- **Live (the default)** is the real comparison. The demo's people join, and they say its lines through
  `POST /utterances` on the demo's timing (`--speed 2` halves the waits, but it batches more lines per run). So the
  coordinator, the gate, the templates and the models all run as they would in a meeting. The host approves each
  drawing card as it arrives, so later turns revise it, and asks for the recap once at the end.
- **Replay** plays the recorded agent outputs and pauses the live agents, so nothing is measured. It shows that the
  script and the report work with no key.
- **CI (`--check`, #234):** the `e2e` job runs the live demo at `--speed 20` against a server on `OVERHEAR_MODEL=fake`
  in both modes (about 35 s). `server/compare/check.ts` then fails the job unless every agent ran in full mode, the
  lean gate skipped batches, lean made fewer model calls than full mode, and the lean recap used its template. The
  fake model draws nothing, so this guards the toggle's plumbing, not the drawings.
- **Report:** what's real and what's recorded; runs, skips, tokens and an estimated $ per mode and per agent, from
  `usage.byAgent` (docs/usage.md); then each mode's notes and final drawings side by side. Prices are in one table,
  `PRICES` in `server/compare/report.ts`, with their source and date. A line from the claude CLI has no tokens, so
  its $ is "n/a", never a guess.
- **Drawings** are plain SVGs of the skeleton elements (`skeletonSvg`), drawn with no browser. They're for comparing
  layouts, not Excalidraw's look.
- **Not covered:** builds, which run the same Opus first build in both modes, and edits. Speech (#232, #233) isn't
  covered either.

## For code

`engineFor(room)` in `server/engine.ts` is the one place that decides the mode, and every lean change branches on it. A drawing agent's lean variant is a `LeanDef` in `LEAN` (`server/agents/lean.ts`), keyed by agent id: its system prompt, how its own drawings are shown to it, how its reply becomes elements and, optionally, a `template` that draws from the new lines with no model call (batch runs only). The coordinator picks it with `engineFor(room) === "lean"`, after the gate. Every model call made for a room carries `RunInput.engine`, so usage can be split by mode.
