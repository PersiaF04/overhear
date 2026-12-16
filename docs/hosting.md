# Hosting Overhear off the laptop (#118)

On the laptop, Overhear runs each agent turn and build through the `claude` CLI. Hosted, there is no CLI: the server calls the Anthropic Messages API directly (`OVERHEAR_MODEL=api`, `server/agents/runApi.ts`). One container serves the UI, the API and the live SSE stream on one port.

## Run the container

```sh
docker build -t overhear .
docker run -p 8787:8787 -v overhear-data:/app/data \
  -e ANTHROPIC_API_KEY=... -e PUBLIC_URL=https://overhear.example.com overhear
```

The server runs as the non-root `node` user (the container starts as root only to hand a root-owned volume at `/app/data` to `node`), exposes 8787 and checks `GET /api/health` every 30 s.

## Environment

| Variable | Needed | What it does |
|---|---|---|
| `OVERHEAR_MODEL` | set to `api` by the image | `api` calls the Anthropic API; anything else uses the `claude` CLI (the local default). |
| `ANTHROPIC_API_KEY` | yes, unless every room connects its own key | The server's key. A room that connected an Anthropic key (#52) runs on that instead. |
| `OVERHEAR_MODEL_ID` | no | Model for builds and edits; default `claude-opus-5-5`. |
| `OVERHEAR_AGENT_MODEL_ID` | no | Model for the listening agents' short turns (25 s each); default `claude-sonnet-5-5`. |
| `OVERHEAR_LEAN_AGENT_MODEL_ID` | no | Model for the agents' turns in a lean room; default `claude-haiku-5-5` ([lean-mode.md](lean-mode.md)). |
| `OVERHEAR_MODEL_EFFORT` | no | `low`, `medium` (default where the model takes it), `high`, `xhigh` or `max`. Lower is faster. |
| `OVERHEAR_ENGINE` | no | `lean` makes lean mode the default for rooms whose host hasn't chosen; anything else means `ai`, today's pipeline ([lean-mode.md](lean-mode.md)). |
| `OVERHEAR_MAX_CLAUDE` | no | Model calls at once (default 1). API calls are light, so 3-4 is fine hosted. |
| `OVERHEAR_CREATE_TOKEN` | yes, on a public address | Starting a room needs this secret in the `x-overhear-create-token` header; without it the server answers 403. Open the site once as `/?create=<token>` (URL-encode the token, e.g. `+` as `%2B`; or use a token of letters and digits, `openssl rand -hex 24`) and that browser keeps it (for this address only) and sends it when you press Start a room. Joining a room by its link stays open. |
| `OVERHEAR_MAX_RUNS_PER_DAY` | yes, on a public address | Model calls per UTC day on the server's own key, across all rooms. Unset: no daily cap; `0`: none at all (rooms need their own key); anything not a whole number stops the server at start. A refused run isn't charged to the room. Rooms on their own key don't count. Resets on restart. |
| `PUBLIC_URL` | yes | The public https address; built apps and QR codes link to it. |
| `PORT` | no | Defaults to 8787. Most hosts set it for you. |
| `VERCEL_TOKEN`, `VERCEL_TEAM_ID` | no | Deploy built apps to Vercel; without them they are served at `/apps/:room/`. |
| `OVERHEAR_GITHUB` | no | The server's "Save to GitHub" needs the `gh` CLI, which is not in the image, so it stays off; rooms can still connect their own GitHub token (#52). |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | no | Spoken replies. `voice/.env` is never copied into the image. |
| `OVERHEAR_TTS` | no | `elevenlabs` (default) or `local`: spoken replies from the optional Kokoro sidecar instead (#233). |
| `OVERHEAR_TTS_URL` | with `OVERHEAR_TTS=local` | The sidecar's address, e.g. `http://tts:8788`. Unset, down or erroring: rooms stay silent, as without a key. |

Put keys in the host's secret store, never in the image or the repo. Locally, the same settings go in `.env` (copied from `.env.example`, which lists every one); `.dockerignore` keeps `.env` out of the image.

## Local voice (optional)

`OVERHEAR_TTS=local` swaps ElevenLabs for a local Kokoro-82M voice (no per-character cost). It runs as a separate Python process, `voice/tts_server.py`, so the main image stays Node-only: run the sidecar on the same machine or as a second service and point `OVERHEAR_TTS_URL` at it. It answers `POST /speak` with WAV, and the server passes the right content type to the browser. Install and licence notes are in the README (Local voice).

## A public server spends your key

Anyone who reaches a hosted address can start a room, and every room's agent turns and builds run on `ANTHROPIC_API_KEY` unless the room connects its own key. The per-room caps (docs/usage.md) bound one room, not how many rooms a stranger starts. On a public address, set both guards:

- `OVERHEAR_CREATE_TOKEN`: only you start rooms. Open `$PUBLIC_URL/?create=$TOKEN` once in your browser (or `curl -X POST $PUBLIC_URL/api/rooms -H "x-overhear-create-token: $TOKEN"`), then share the room link with your team.
- `OVERHEAR_MAX_RUNS_PER_DAY`: a ceiling on a whole day's spend, e.g. 500.

Also set a monthly spend limit on the key in the Anthropic console.

## Persistence

Everything Overhear keeps lives under `data/` (rooms in `data/rooms`, built apps and every version in `data/apps`, app data in `data/apps-db`). Mount a persistent volume at `/app/data`, or a redeploy starts empty. Run one instance: the files are not shared between machines.

## Where to run it

All three run a long-lived Node server with SSE and a disk. Prices are rough monthly figures for one small always-on instance (about 512 MB-1 GB RAM) plus a 1 GB volume; check each pricing page before choosing.

| Host | Rough cost | Fit |
|---|---|---|
| Fly.io | about $4-7 | Deploys this Dockerfile as is (`fly launch`, `fly volumes create data`). Machines can stop when idle; keep one running so SSE rooms stay open. |
| Railway | $5 plan, covering about that much usage; roughly $5-10 in all | Builds from the Dockerfile on push; add a volume at `/app/data` in the dashboard. Simplest setup. |
| Render | $7 Starter + about $0.25 for the disk | Docker web service with a persistent disk. The free tier sleeps and has no disk, so it doesn't fit. |

The choice is Persia's. Whichever it is: set `PUBLIC_URL` to its https address, add the keys as secrets, and attach the volume before the first real room.

## Errors

The server keeps recent errors and logs one scrubbed JSON line for each; no transcript text or keys are logged. Set `OVERHEAR_ADMIN_TOKEN` to read them at `GET /api/health/errors`. To add a hosted service such as Sentry later, see [docs/errors.md](errors.md).
