// Room server entry point: rooms + routes, the live agent coordinator, and the offline replay.
import { createServer } from "node:http";
import { health } from "./health.ts";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";
import { createCoordinator } from "./agents/coordinator.ts";
import { runClaude } from "./agents/runClaude.ts";
import { createReplay } from "./replay/player.ts";
import { gateCoordinator, limitConcurrency } from "./wiring.ts";
import { createStatic } from "./static.ts";
import { createTts } from "./tts.ts";
import { createSteer, voiceChange } from "./build/steer.ts";
import type { Coordinator } from "./ports.ts";
import { createBuilder } from "./build/builder.ts";
import { createDeploy } from "./build/deploy.ts";
import { createGithubSaver, createRepoSave, githubEnabled } from "./build/github.ts";

const port = Number(process.env.PORT ?? 8787);
/** OVERHEAR_MAX_CLAUDE: concurrent claude calls; anything not a whole number >= 1 means 1. */
const maxClaude = () => Math.max(1, Math.floor(Number(process.env.OVERHEAR_MAX_CLAUDE)) || 1);

export const rooms = createRooms();
const replay = createReplay(rooms);
// One shared limiter: a build waits for agent turns instead of spawning another claude process.
const run = limitConcurrency(runClaude, maxClaude());
// Without VERCEL_TOKEN, built apps are kept in memory and served at /apps/:roomId/.
const apps = new Map<string, string>();
const built = new Map<string, string>();
const previews = new Map<string, string>();
const running = new Map<string, AbortController>();
const jobs = new Map<string, Promise<void>>();
const history = new Map<string, string[]>();
const deploy = createDeploy(process.env, { apps });
const build = createBuilder({ rooms, run, built, previews, running, jobs, history, deploy });
const steer = createSteer({ rooms, run, deploy, build, built, jobs, history });
// "Helper, make it dark" from someone in the room changes the app once a build exists; anything else goes to the agents.
const steerByVoice = (inner: Coordinator): Coordinator => ({
  nudge: (roomId) => inner.nudge(roomId),
  onUtterance(roomId, u) {
    const text = voiceChange(u.text); const room = rooms.get(roomId);
    if (text && !u.ignored && room && room.build.status !== "idle" && room.participants.some((p) => p.id === u.speakerId)) {
      try { steer.change(roomId, u.speakerId, text); return; } catch { /* not steerable now: let the agents hear it */ }
    }
    inner.onUtterance(roomId, u);
  },
});
// Live agents stay quiet in a room while its recorded demo plays. OVERHEAR_AGENTS=off disables them.
if (process.env.OVERHEAR_AGENTS !== "off") {
  rooms.setCoordinator(steerByVoice(gateCoordinator(createCoordinator(rooms, run), replay.isReplaying)));
}
export const deps: RouteDeps = {
  rooms,
  build,
  steer,
  speak: createTts(),
  previews,
  replay: (roomId, script) => {
    if (!rooms.get(roomId)) throw new RoomError(404, "room not found");
    try { replay(roomId, script); } catch { throw new RoomError(400, "unknown script"); }
  },
};
// "Save to GitHub" uses the signed-in gh CLI: on with OVERHEAR_GITHUB=1, off with 0, else on if `gh auth status` passes.
void githubEnabled(process.env).then((on) => {
  if (on) deps.saveRepo = createRepoSave(rooms, built, createGithubSaver());
});
const routes = createRoutes(deps);
const serveUi = createStatic();

export const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  const app = req.method === "GET" ? /^\/apps\/([^/?#]+)\/?(?:\?.*)?$/.exec(req.url ?? "") : null;
  if (app && apps.has(app[1])) {
    // Sandboxed: generated code runs in an opaque origin and cannot fetch or post to the room API.
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "sandbox allow-scripts allow-forms allow-modals allow-popups; connect-src 'none'; form-action 'none'" });
    return void res.end(apps.get(app[1]));
  }
  if (!req.url?.startsWith("/api/") && req.method === "GET" && serveUi(req, res)) return;
  void routes(req, res);
});

if (import.meta.main) {
  server.on("error", (e) => { console.error("server failed to start:", e); process.exit(1); });
  server.listen(port, () => {
    // Once serving, a demo must not die on one bad request or agent turn: log it and keep going.
    process.on("uncaughtException", (e) => console.error("uncaught:", e));
    process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));
    console.log(`overhear server on :${port}`);
  });
}
