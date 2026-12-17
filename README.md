<h1 align="center">Overhear</h1>
<p align="center"><b>The hackathon helper that listens.</b> Talk through your idea; agents take the notes and draw the mockup while you speak.</p>
<p align="center">
  <a href="https://github.com/PersiaF04/overhear/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/PersiaF04/overhear/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="kind: product" src="https://img.shields.io/badge/kind-product-blue">
  <a href="https://orchestra.stacksquare.ai"><img alt="event: Orchestra" src="https://img.shields.io/badge/event-Orchestra%20London%202026-blue"></a>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61dafb">
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22-339933">
</p>

## At a glance

[![Overhear at a glance: five layers. The team at the table talks out loud and says "helper, ..." to steer, and the host (or everyone) approves each change. On each laptop in Chrome, Start listening sends that person's own mic (own mic = own speaker) to browser speech recognition and finished lines to the room server; the laptop shows the shared Excalidraw canvas with the live transcript, approval cards with what was said and a preview, and live notes. The room server keeps rooms in memory (transcript, notes, votes, canvas), receives votes, streams state back over SSE, and can play a recorded demo conversation. New lines go to the agent team: a coordinator batches lines and interrupts on "helper, ...", and runs the Scribe (writes notes), the Sketcher (draws mockups) and the Architect (draws architecture), each calling Claude (claude -p) per turn; their proposals and notes go back to the room server. On the right, the laptop can sign in (optional): the room server's sign-in keeps you the same person on every device while guests need no account, and it exchanges a one-time code with GitHub or Google sign-in (OAuth with PKCE) without keeping any provider token.](docs/architecture/overview.svg)](docs/architecture/overview.svg)

Editable source: [`docs/architecture/overview.excalidraw`](docs/architecture/overview.excalidraw) (open it at [excalidraw.com](https://excalidraw.com) via *Open*). Re-render with `node docs/architecture/render.mjs docs/architecture/overview.excalidraw`. The model behind it is [`docs/architecture/architecture.yaml`](docs/architecture/architecture.yaml).

## The idea

At a hackathon the best ideas are said out loud and lost the moment someone stops to type. Overhear is an open mic for your table. Everyone joins a room from their own laptop and presses **Start listening**. A small team of agents listens:

- **Scribe** keeps Granola-style notes: ideas, decisions, questions, todos, and who said them.
- **Sketcher** draws mockups of what you're describing on a shared Excalidraw canvas.
- **Architect** draws the architecture and flows.

Drawings land on the shared canvas as you talk, with no approval step. Only a build waits: "Engineer, build it" shows **Build it** / **Don't build it** (decided by the host, or by everyone). Say "helper, ..." to steer an agent mid-task.

Two fixed names you can talk to ([docs/build-steering.md](docs/build-steering.md)):

| Say | Who | Does |
|---|---|---|
| "Helper, ..." | **Helper** | Draws: steers the Scribe, Sketcher and Architect ("Helper, draw the login screen") |
| "Engineer, ..." | **Engineer** | Builds: "Engineer, build it" puts a **Build the app** card in the Build tab with **Build it** / **Don't build it**; once the app is live, "Engineer, make it dark" changes it straight away |

Only the first word counts (after an optional "hey"): "we need an engineer for this" triggers nothing.

## Demo

1. `cp .env.example .env && npm i`, then `npm start` (builds the UI and serves app + API on http://localhost:8787). With the `claude` CLI signed in, `.env` needs no edits; each commented line in it switches a feature on, and variables set in the shell win over it. For development: `npm run server` and `npm run dev`. Teammates on other laptops need HTTPS for the mic: `cloudflared tunnel --url http://localhost:8787`. To host it without the laptop (Docker, `OVERHEAR_MODEL=api`), see [docs/hosting.md](docs/hosting.md).
2. Start a room, share the code, press **Start listening**, and talk.
3. No mic? Use **Replay demo** to play a recorded conversation end to end.
   To compare costs, a room can run on lean mode, which uses fewer AI calls ([docs/lean-mode.md](docs/lean-mode.md)).
4. Once **Build & deploy** is live, the host can press **Save to GitHub** to back the app up in a new private repo (index.html, BRIEF.md, README.md) via the signed-in `gh` CLI. On when `gh auth status` passes at startup; force with `OVERHEAR_GITHUB=1` or off with `OVERHEAR_GITHUB=0`.
5. Rooms and laptop-hosted apps survive a restart: they are saved under `data/rooms` and `data/apps` (`OVERHEAR_PERSIST=0` keeps them in memory). Join keys and connected accounts are never saved, so after a restart everyone joins again (the first to join becomes host) and the host reconnects accounts; a build that was running shows as failed.

### Voice front end (PolyAI + AutoCua)

A PolyAI live voice agent joins the room as "Voice agent": it passes requests to the agents ("Helper, ..."), reads room status, votes, researches with an AutoCua browser agent and, only after a spoken yes, builds and deploys.

1. `python -m venv voice/.venv`, then `voice/.venv/Scripts/pip install python-dotenv AutoCua`.
2. `cp voice/.env.example voice/.env` (git-ignored) and fill in `Polyai_API_KEY` and `OPENROUTER_API_KEY`, then drop the PolyAI module in as `voice/service.py`.
3. `voice/.venv/Scripts/python voice/overhear_voice.py --room ABCDE [--server http://localhost:8787] [--host-id <id>]`. Only the host can deploy and the voice's own vote never decides a proposal: pass the host's participant id (browser localStorage `overhear:<room>`) to let the voice act for them. Without `service.py` it uses a typed stub: `/tool ask_helper {"instruction": "draw a login screen"}`.

### Researcher (cloud AutoCua, Claude or local AutoCua)

A side agent joins as "Researcher" and browses for the team. Say "Helper, research the best vector databases", "Helper, find a USB mic under £50 on Amazon" or "Helper, look up Vercel pricing" (also "search" and "compare"). It posts "On it: ...", then one "Research: name - price - URL" line per result; links show as preview chips in the transcript. One task runs at a time, up to 3 queue.

Run `voice/.venv/Scripts/python voice/researcher.py --room ABCDE [--server http://localhost:8787]`. Start a line with find, research, look up, search or compare ("Helper," in front is optional). With `AUTOCUA_MCP_URL` and `AUTOCUA_MCP_TOKEN` in `voice/.env` it uses the team's hosted AutoCua browser over MCP (`--engine cloud`) and posts a live view link so everyone can watch. Otherwise it researches with your signed-in Claude Code (web search and fetch only), so no key is needed. `--engine autocua` drives Chrome with an AutoCua browser agent instead and needs `OPENROUTER_API_KEY` in `voice/.env`.

### One shared mic (speaker separation)

When several people share one laptop mic, run this on that laptop instead of pressing Start listening:

1. `voice/.venv/Scripts/pip install -r voice/requirements.txt`, and put `ELEVENLABS_API_KEY` in `voice/.env`.
2. `voice/.venv/Scripts/python voice/shared_mic.py --room ABCDE [--server http://localhost:8787]`. Ctrl+C stops it.
   On Windows, `powershell -File scripts/shared-mic.ps1 ABCDE` does both steps (it sets up `voice/.venv` the first time).

Each voice joins the room as Speaker 1, Speaker 2, ... with its own mute button (the agents ignore muted speakers). Audio streams to ElevenLabs realtime speech-to-text (`scribe_v3_live`, `diarize=true`), so each line shows up after a short pause; `--batch` uses the old ~12 s chunks, in which ElevenLabs renumbers speakers every chunk. Realtime speaker ids hold all session; for stable speakers in `--batch` also install `voice/requirements-speakers.txt` (SpeechBrain's ECAPA voice model, CPU only, ~80 MB on first run): each chunk's voices are then matched to the session's known voices by cosine similarity (`OVERHEAR_SPEAKER_THRESHOLD`, default 0.75). Without it, speaker numbers may shift between chunks. Echo guard: a heard line that closely matches something Overhear or another participant said in the last minute (the spoken-mode lines, Researcher posts) is dropped, so the helper's voice doesn't come back as a speaker. It matches text, not audio: a person repeating a recent line word for word is dropped too. None of the hackathon partners offer diarization, so this uses ElevenLabs. Anyone in the room can tap a speaker and say "That's me" to take that voice's lines as their own ([docs/shared-mic.md](docs/shared-mic.md)).

No ElevenLabs: `--stt local` (or `OVERHEAR_STT=local` in `voice/.env`) transcribes on the laptop itself with faster-whisper and silero VAD (`small.en` on a CPU, `distil-large-v3` on a CUDA GPU, `--stt-model` to change it; downloaded once to `~/.cache/overhear`). Install with `pip install --no-deps faster-whisper==1.2.1` then `pip install -r voice/requirements-local.txt` (the `--no-deps` keeps PyAV's GPL FFmpeg out). Each pause ends a line, and each line is one voice: matched like `--batch`. Local needs `voice/requirements-speakers.txt` and voice matching on: with matching off it pauses rather than post lines nobody is named on. Latency and limits: [docs/shared-mic.md](docs/shared-mic.md#local-speech-to-text---stt-local).

On a Zoom, Discord or Meet call, add `--call` (alias `--loopback`) on the one laptop running the shared mic: it also records that laptop's sound output, so remote callers are separated into speakers like people in the room. Install `voice/requirements-call.txt` (soundcard, BSD-3-Clause). It works on Windows (WASAPI loopback) and Linux (PulseAudio/PipeWire monitor). On a Mac, install a virtual audio device and name it: `--call BlackHole`. Wear headphones on that laptop, and tell the remote callers they are being transcribed ([docs/shared-mic.md](docs/shared-mic.md#calls---call)).

### Local voice (optional Kokoro sidecar)

Spoken replies come from ElevenLabs by default. To make them locally instead (no per-character cost), run the Kokoro-82M sidecar (Apache-2.0, CPU is enough) and start the room server with `OVERHEAR_TTS=local OVERHEAR_TTS_URL=http://127.0.0.1:8788`:

1. A clean Python 3.10-3.12 venv: `py -3.12 -m venv voice/.tts`, then `voice/.tts/Scripts/pip install -r voice/requirements-tts.txt`. The file's comments give the exact commands (CPU torch first, then kokoro and misaki with `--no-deps`).
2. `voice/.tts/Scripts/python voice/tts_server.py [--port 8788] [--voice bm_george]`. The first run downloads the weights (~330 MB) from Hugging Face.

If the sidecar is down, the room stays silent, the same as with no ElevenLabs key. Licence: a plain `pip install kokoro` pulls in espeak-ng and phonemizer (GPL-3.0) and num2words (LGPL-2.1). We leave them out. `voice/kokoro_safe.py` stubs the espeak fallback, so a word outside misaki's dictionary is skipped instead of guessed, and it spells numbers itself (`voice/numwords.py`). The sidecar won't start if any of those packages can be imported (`OVERHEAR_TTS_STRICT=0` only warns).

### End-to-end tests

`npm run build && npx playwright test` starts the real server (`e2e/server.ts`) on a free port with `OVERHEAR_AGENTS=off` and `OVERHEAR_MODEL=fake`, then runs `e2e/smoke.spec.ts` on desktop and iPhone 13 viewports: start a room, type a line, build, open the app, and a guest joins and sees the transcript. `OVERHEAR_MODEL=fake` is for tests only: builds return a fixed small page and agents a fixed "nothing to add". CI runs it in the `e2e` job. Every CI check, why it exists and how to fix a failure: [docs/ci.md](docs/ci.md).

## Architecture (C4)

<details><summary>Context and containers</summary>

```mermaid
flowchart LR
  T[Teammates] -->|talk, approve, steer| UI[Room UI<br/>React + Excalidraw]
  UI -->|own mic| WS[Browser speech recognition]
  UI <-->|lines, votes / room state via SSE| S[Room server<br/>Node 22]
  S -.->|spoken lines, OVERHEAR_TTS=local| TTS[Local TTS sidecar<br/>optional, Python, Kokoro-82M]
  S --> C[Agent coordinator<br/>Scribe, Sketcher, Architect]
  C -->|claude -p| CL[Claude]
  C -->|notes, proposals| S
  R[Replay script] --> S
```
</details>

Started at the [Orchestra hackathon](https://orchestra.stacksquare.ai) by Stacksquare (12 Dec 2026); now a product. See [BRIEF.md](BRIEF.md) and [docs/decisions.md](docs/decisions.md).
