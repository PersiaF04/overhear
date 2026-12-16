# Lean mode

Lean mode is a toggle, not a replacement (#223). Each room runs one of two pipelines:

- `ai` (the default) is today's pipeline. The Scribe, Sketcher and Architect run on Claude, and so do builds and the recap.
- `lean` hands the work that doesn't need a frontier model to deterministic engines and cheaper models.

Running the same conversation through both modes lets us compare cost and quality before we decide anything.

## Status

The switch (#224), the gate (#227) and the lean Architect (#228) are in. Everything else in a lean room still runs today's pipeline. The rest arrives in #229-#233: layout engines, template screens, cheaper models and local speech. #226 measures the two modes side by side.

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

Skips are counted per room and agent (`usage.skipped(roomId)`, in memory) so the comparison (#226) can show what the gate saves. To widen or narrow the gate, edit the word lists.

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

## For code

`engineFor(room)` in `server/engine.ts` is the one place that decides the mode, and every lean change branches on it. A drawing agent's lean variant is a `LeanDef` in `LEAN` (`server/agents/lean.ts`), keyed by agent id: its system prompt, how its own drawings are shown to it, and how its reply becomes elements. The coordinator picks it with `engineFor(room) === "lean"`, after the gate. Every model call made for a room carries `RunInput.engine`, so usage can be split by mode.
