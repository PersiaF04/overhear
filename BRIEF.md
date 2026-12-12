# Overhear: the hackathon helper that listens

## The idea (Persia's words, condensed)
A very simple Granola-style meeting-notes POC, but always listening like Wispr Flow: an open mic "hackathon helper" that hangs around while a team ideates out loud. Multiple speakers. The agent listens and does the work: it keeps live notes and decisions so ideas aren't lost when people would otherwise stop to type, and turns what's said into mockups and diagrams on the fly in Excalidraw, backed by a swarm of agents. Multiplayer agent use: a shared canvas everyone sees, an approval step (the host, or everyone) before agent changes land, and the team can steer it by voice mid-task ("helper, make that a mobile screen") while it keeps track. Narrow focus: hackathon ideation.

## Users
A hackathon team of 2-4 people at one table, each on their own laptop (or one shared laptop). Not experts: it must be dead simple.

## First screen and the wow moment
- Entry URL `/` : "Start a room" (one big button) or join with a code. Name field. Then the room.
- Room: one big **Start listening** button (browser mic permission). Layout: shared Excalidraw canvas in the centre; left rail: live transcript (speaker-coloured lines, interim text); right rail: **Notes** (ideas / decisions / questions / todos) and **Approvals** (proposal cards); top strip: the agent team with live states (listening, thinking, drawing, waiting for approval); room code + participants with mic indicators.
- Wow (under 2 minutes, no narrator): two people talk about an idea; within ~15 s notes appear and an agent proposes a mockup; the card shows what was said and a preview; someone taps Approve and the drawing lands on everyone's canvas. Someone says "helper, add a timeline under the preview" and the drawing agent visibly switches task and proposes the change.

## Agents (server side, `claude -p` headless, lean flags)
- **Scribe**: turns new transcript into notes (idea/decision/question/todo, with who said it).
- **Sketcher**: proposes Excalidraw mockups of the product being discussed (screens, UI layout).
- **Architect**: proposes architecture / flow diagrams (boxes + labelled arrows).
- A coordinator runs them when enough new speech has arrived (or on a directive / nudge), keeps one in flight per agent, places new drawings in free canvas space, and on a directive interrupts the relevant agent and re-runs it with the instruction first.
- Agents see: recent transcript, current notes, a compact summary of the canvas (titles + boxes), and pending proposals. Output strict JSON validated against the contract; invalid output is retried once then dropped.

## Stack
Vite + React 19 + TS + Tailwind v4 (UI); Node 22 TS server with native type stripping (node:http, SSE, in-memory rooms); `@excalidraw/excalidraw`; Web Speech API. Contract: `src/shared/contract.ts`.

## Fallbacks (required)
- Replay: `POST /api/rooms/:id/replay {script:"demo"}` plays a recorded 2-person conversation (the "agent-native Premiere Pro / Cursor for storytelling" idea) into the room with recorded agent outputs, so the full demo runs with no mic and no Claude.
- If `claude` isn't available or times out (25 s), use the recorded outputs for the replay script and show the agent as "waiting".
- Non-Chrome browser: show a clear message and a text box to type lines instead.

## Acceptance checks
1. Two browsers join the same room by code; both see the same transcript, notes, approvals and canvas live (SSE).
2. Speaking (or typing) lines produces notes within ~15 s and at least one proposal card with a preview.
3. Approve (host mode: host only; everyone mode: all listening participants) puts the elements on every canvas; reject removes the card.
4. A line starting "helper" shows as a directive, the matching agent shows "interrupted" then works on it, and the next proposal follows the instruction.
5. Replay demo runs end to end offline.
6. `npm test` and `npm run build` pass in CI.

## First-run checklist
Mic permission prompt explained in one line; empty states say what to do ("Start listening and talk about your idea"); room code big and copyable; works at 1440x900 and on a projector.

## Keep
README standard (badges, At a glance with the Excalidraw overview, idea, demo, C4) and `docs/architecture/architecture.yaml`: add to them, never replace; update in the same PR as any new box or arrow.
