# Lean mode

Lean mode is a toggle, not a replacement (#223). Each room runs one of two pipelines:

- `ai` (the default) is today's pipeline. The Scribe, Sketcher and Architect run on Claude, and so do builds and the recap.
- `lean` hands the work that doesn't need a frontier model to deterministic engines and cheaper models.

Running the same conversation through both modes lets us compare cost and quality before we decide anything.

## Status

This is only the switch (#224). For now a lean room still runs today's pipeline. Lean behaviour arrives in #227-#233: gating the drawing agents, layout engines, template screens, cheaper models and local speech. #226 measures the two modes side by side.

## Choosing the mode

- **Server default:** `OVERHEAR_ENGINE=lean` makes rooms that haven't chosen run lean. Unset, or any other value, means `ai`.
- **Per room (the host):** `POST /api/rooms/:id/engine { participantId, engine: "ai" | "lean" }` returns 204. A non-host gets 403, and any other value gets 400. The room's setting overrides the server default and shows as `RoomState.engine`. If it's absent, the room follows the server default.
- **Replay:** `POST /api/rooms/:id/replay { script: "demo", engine: "lean", participantId }` sets the room's engine (host only), then plays the demo. That runs one conversation through either mode.

## For code

`engineFor(room)` in `server/engine.ts` is the one place that decides the mode, and every lean change branches on it. Every model call made for a room carries `RunInput.engine`, so usage can be split by mode.
