<h1 align="center">Overhear</h1>
<p align="center"><b>The hackathon helper that listens.</b> Talk through your idea; agents take the notes and draw the mockup while you speak.</p>
<p align="center">
  <a href="https://github.com/PersiaF04/overhear/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/PersiaF04/overhear/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="kind: hack" src="https://img.shields.io/badge/kind-hack-orange">
  <a href="https://orchestra.stacksquare.ai"><img alt="event: Orchestra" src="https://img.shields.io/badge/event-Orchestra%20London%202026-blue"></a>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61dafb">
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22-339933">
</p>

## At a glance

The hand-drawn overview (`docs/architecture/overview.svg`, editable `overview.excalidraw`) is being drawn; until it lands, the model is in [`docs/architecture/architecture.yaml`](docs/architecture/architecture.yaml) and the C4 views below.

## The idea

At a hackathon the best ideas are said out loud and lost the moment someone stops to type. Overhear is an open mic for your table. Everyone joins a room from their own laptop and presses **Start listening**. A small team of agents listens:

- **Scribe** keeps Granola-style notes: ideas, decisions, questions, todos, and who said them.
- **Sketcher** draws mockups of what you're describing on a shared Excalidraw canvas.
- **Architect** draws the architecture and flows.

Nothing lands on the shared canvas until it's approved (by the host, or by everyone). Say "helper, ..." to steer an agent mid-task.

## Demo

1. `npm i`, then `npm run server` and `npm run dev` in two terminals (Chrome, mic allowed).
2. Start a room, share the code, press **Start listening**, and talk.
3. No mic? Use **Replay demo** to play a recorded conversation end to end.

## Architecture (C4)

<details><summary>Context and containers</summary>

```mermaid
flowchart LR
  T[Teammates] -->|talk, approve, steer| UI[Room UI<br/>React + Excalidraw]
  UI -->|own mic| WS[Browser speech recognition]
  UI <-->|lines, votes / room state via SSE| S[Room server<br/>Node 22]
  S --> C[Agent coordinator<br/>Scribe, Sketcher, Architect]
  C -->|claude -p| CL[Claude]
  C -->|notes, proposals| S
  R[Replay script] --> S
```
</details>

Built for the [Orchestra hackathon](https://orchestra.stacksquare.ai) by Stacksquare. See [BRIEF.md](BRIEF.md) and [docs/decisions.md](docs/decisions.md).
