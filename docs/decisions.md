# Decisions

- 2026-12-12 Stack: Vite + React 19 + TS + Tailwind v4 for the UI (one rich interactive screen: live canvas, transcript, approvals). Node 22 server in TypeScript run with native type stripping (node:http, Server-Sent Events, in-memory rooms): one stateful process makes live multiplayer simple, no extra realtime service or account.
- 2026-12-12 Speech: browser Web Speech API (Chrome), one mic per laptop, so speaker = participant with no diarisation step and no API key. Fallback: replay a recorded conversation.
- 2026-12-12 Agents: the server runs `claude -p` (Claude Code headless, Persia's subscription, lean flags) per agent turn. No API key needed. Fallback: recorded agent outputs for the replay script.
- 2026-12-12 Canvas: Excalidraw React component; agents emit element skeletons, the UI converts them. Approved elements form the shared canvas; pending ones show as previews on approval cards.
- 2026-12-12 Build: two swarms by path (Claude: server + contract; Devin: UI), contract first.
