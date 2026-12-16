// Room server entry point: rooms + routes, the live agent coordinator, and the offline replay.
import { createServer } from "node:http";
import { health } from "./health.ts";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";
import { createWaitlist } from "./waitlist.ts";
import { createCoordinator } from "./agents/coordinator.ts";
import { pickRunModel } from "./agents/runApi.ts";
import { createReplay } from "./replay/player.ts";
import { gateCoordinator, limitConcurrency } from "./wiring.ts";
import { createStatic } from "./static.ts";
import { ttsFromEnv } from "./tts.ts";
import { createSteer } from "./build/steer.ts";
import { createEngineer } from "./build/voice.ts";
import type { Coordinator, RunModel } from "./ports.ts";
import { createFileStore } from "./backends/store.ts";
import { createDataRoutes } from "./backends/routes.ts";
import { createSecretRoutes } from "./backends/secrets.ts";
import { injectKit, MEMORY_KIT } from "./build/kit.ts";
import { createBuilder } from "./build/builder.ts";
import { createDeploy } from "./build/deploy.ts";
import { createVault, KINDS } from "./accounts.ts";
import { createDailyCap, createUsage } from "./usage.ts";
import { createRepoReader } from "./repo/reader.ts";
import { proposeCurrent } from "./repo/context.ts";
import { createRecapper } from "./recap/recap.ts";
import { clientErrorsRoute, createErrorLog, errorsRoute } from "./ops/errors.ts";
import { createIssueExporter } from "./recap/issues.ts";
import { createApiSaver, createGithubSaver, createRepoSave, githubEnabled } from "./build/github.ts";
import { createJsonRoomStore } from "./persist/rooms.ts";
import { appPages, loadAppFiles } from "./persist/apps.ts";
import { startRetention, sweepOrphanData } from "./privacy.ts";
import { withEngine } from "./engine.ts";
import { createMemorySync } from "./memory/sync.ts";
import { graphFromEnv } from "./memory/neo4j.ts";
import { authFromEnv, createAuthRoutes, isAuthPath, signedIn } from "./auth/routes.ts";
import { listenClock, siteLinks, trialFor, trialFromEnv } from "./trial.ts";

const port = Number(process.env.PORT ?? 8787);
/** OVERHEAR_MAX_CLAUDE: concurrent claude calls; anything not a whole number >= 1 means 1. */
const maxClaude = () => Math.max(1, Math.floor(Number(process.env.OVERHEAR_MAX_CLAUDE)) || 1);

// Rooms and built apps survive a restart (#94): data/rooms and data/apps. OVERHEAR_PERSIST=0 keeps everything in memory (as tests do).
const persist = process.env.OVERHEAR_PERSIST !== "0" && !process.env.NODE_TEST_CONTEXT;
// Team memory (#95, docs/team-memory.md): rooms write their notes, drawings and repo map through to the team's graph.
// Only on a server that is one team's (OVERHEAR_TEAM set): every room on it shares what it decided with the others.
const team = process.env.OVERHEAR_TEAM;
const memory = team ? createMemorySync({ store: graphFromEnv(process.env), team }) : undefined;
export const rooms = createRooms({ ...persist && { store: createJsonRoomStore("data/rooms") }, onChange: memory?.onChange,
  // #119: a deleted room (by its host, or by the retention sweep) takes its built app, saved data and team memory with it.
  beforeRemove: (roomId) => { forget(roomId); void memory?.forget(roomId); },
  onApproved: (roomId, p) => engineer.onApproved(roomId, p) }); // #213: an approved build card starts the build
for (const id of rooms.ids()) memory?.onChange(rooms.get(id)!);
void memory?.prune(rooms.ids());
const saved = persist ? loadAppFiles("data/apps") : undefined;
// Failed builds, agent errors and crashes: scrubbed JSON log lines plus GET /api/health/errors (docs/errors.md).
const errors = createErrorLog();
const watched = errors.watchBuilds(rooms);
const replay = createReplay(rooms);
// One shared limiter: a build waits for agent turns instead of spawning another claude process.
// A room that connected an Anthropic key runs on it (#52); the server's own login or key otherwise.
// OVERHEAR_MODEL=api calls the Anthropic API directly (hosting, #118); the claude CLI is the default.
// Per-room usage counters and caps (#120, docs/usage.md): every call is counted (and refused once capped) before it queues.
const runModel = pickRunModel();
// #236: trial rooms get the free-trial caps only with OVERHEAR_TRIAL_LIMITS=on (docs/usage.md "Free trial").
const trialLimits = trialFromEnv();
const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: (id) => !!vault.token(id, "anthropic"),
  trial: (id) => trialFor(trialLimits, rooms.get(id)) });
// A public server's whole-day guard on its own key (docs/hosting.md): checked before a room is charged, counted at dispatch.
const daily = createDailyCap();
const dailyCheck = (roomId?: string) => roomId && vault.token(roomId, "anthropic") ? undefined : daily.check();
const admitted = (inner: RunModel): RunModel => (input) => { const over = dailyCheck(input.roomId); return over ? Promise.reject(over) : inner(input); };
// #224: every call made for a room carries that room's engine ("ai" | "lean", docs/lean-mode.md).
const run = withEngine(admitted(usage.wrap(limitConcurrency(usage.recheck((input) => {
  const apiKey = input.roomId ? vault.token(input.roomId, "anthropic") : undefined;
  const over = apiKey ? undefined : daily.take();
  if (over) return Promise.reject(over);
  return runModel(apiKey ? { ...input, apiKey } : input);
}), maxClaude()))), rooms.get);
// Without VERCEL_TOKEN, built apps are kept in memory and served at /apps/:roomId/.
const apps = saved?.apps ?? new Map<string, string>();
const built = saved?.built ?? new Map<string, string>();
const previews = new Map<string, string>();
const running = new Map<string, AbortController>();
const jobs = new Map<string, Promise<void>>();
const history = saved?.history ?? new Map<string, string[]>();
// One shot: every built app can have its own saved, shared data (docs/one-shot.md). Built-in provider: JSON files in data/apps-db.
const store = createFileStore("data/apps-db", (app) => { if (rooms.get(app)) rooms.setBuild(app, { data: store.summary(app) }); });
const dataRoutes = createDataRoutes(store, (app) => apps.has(app) || rooms.get(app)?.build.mode === "oneshot");
const kitBase = (roomId: string) => `${process.env.PUBLIC_URL ?? ""}/apps/${roomId}/`;
// Bring your own accounts (#52): the room's tokens are used instead of the server owner's when connected.
let githubDefault = false;
const vault = createVault({
  publish: (roomId, a) => { if (rooms.get(roomId)) { rooms.setAccounts(roomId, a); usage.refresh(roomId); } },
  defaults: () => ({ vercel: !!process.env.VERCEL_TOKEN, github: githubDefault, builder: true }), // builds always have the server's claude CLI; OVERHEAR_AGENTS only stops the listening agents
});
// Tokens are never saved, so a reloaded room shows only the server's defaults until its host reconnects.
for (const roomId of rooms.ids()) rooms.setAccounts(roomId, vault.view(roomId));
// App keys never reach the page (#52): one-shot apps call /apps/:room/secret/:name and the server adds the key.
const secretRoutes = createSecretRoutes(vault);
const ownDeploy = createDeploy(process.env, { apps });
// A room that connected Vercel deploys to its own account (#52); otherwise the server's (or /apps hosting).
const roomVercel = (roomId: string) => vault.token(roomId, "vercel");
const deployPage: typeof ownDeploy = (roomId, html) => {
  const token = roomVercel(roomId);
  return token ? createDeploy({ VERCEL_TOKEN: token, PUBLIC_URL: process.env.PUBLIC_URL })(roomId, html) : ownDeploy(roomId, html);
};
const onVercel = (roomId: string) => !!(process.env.VERCEL_TOKEN || roomVercel(roomId));
const oneshot = (roomId: string) => rooms.get(roomId)?.build.mode === "oneshot";
/** One-shot pages get the kit at deploy time, so edits and Undo always start from the app's own code.
 * Laptop-hosted pages get it when served instead (appPages), with the current PUBLIC_URL. */
const deploy: typeof deployPage = (roomId, html) =>
  deployPage(roomId, oneshot(roomId) && onVercel(roomId) ? injectKit(html, kitBase(roomId)) : html);
// Laptop-hosted apps: every version keeps its own link, /apps/:room/v/:n/ (Vercel deploys already have one each).
const versionUrl = (roomId: string, n: number, url: string) => onVercel(roomId) ? url : `${kitBase(roomId)}v/${n}/`;
const buildApp = createBuilder({ rooms: watched, run, built, previews, running, jobs, history, deploy, versionUrl, atomic: saved?.atomic });
const steer = usage.guardSteer(createSteer({ rooms: watched, run, deploy, build: buildApp, built, jobs, history, previews, versionUrl, atomic: saved?.atomic }));
/** "Build it" from the route: refused in plain words once the room is capped, else counted (#120). */
const build: typeof buildApp = (roomId, opts) => { const over = dailyCheck(roomId); if (over) throw over; usage.startBuild(roomId); return buildApp(roomId, opts); };
// #212: "Engineer, make it dark" from someone in the room changes the app once a build exists; "Helper, …" and the rest go to the agents.
// #213: "Engineer, build it" proposes a build card; approving it runs the same build as the button.
const refusal = (roomId: string) => { try { usage.check(roomId, "builds"); return dailyCheck(roomId)?.message; } catch (e) { return (e as Error).message; } };
// #215: the replay's build card carries a recorded app, so the demo builds offline.
const engineer = createEngineer({ rooms, steer, build: (roomId, card) => build(roomId, { recorded: replay.recordedPage(card.id) }), refusal });
const steerByVoice = (inner: Coordinator): Coordinator => engineer.route(inner);
// Live agents stay quiet in a room while its recorded demo plays. OVERHEAR_AGENTS=off disables them.
if (process.env.OVERHEAR_AGENTS !== "off") {
  rooms.setCoordinator(steerByVoice(gateCoordinator(usage.guardAgents(createCoordinator(rooms, errors.watchAgents(run), { memory: memory?.context, onSkip: usage.skip })), replay.isReplaying)));
}
export const deps: RouteDeps = {
  rooms,
  vault,
  build,
  steer,
  usage,
  createToken: process.env.OVERHEAR_CREATE_TOKEN || undefined,
  links: siteLinks(),
  waitlist: createWaitlist({ file: "data/waitlist.json", adminToken: process.env.OVERHEAR_ADMIN_TOKEN || undefined, trustProxy: process.env.OVERHEAR_TRUST_PROXY === "1" }),
  speak: ttsFromEnv(),
  previews,
  recap: createRecapper((id) => rooms.get(id), run),
  exportIssues: createIssueExporter({ get: rooms.get, token: (id) => vault.token(id, "github"), setNoteExport: rooms.setNoteExport }),
  previewPage: (roomId, html) => rooms.get(roomId)?.build.mode === "oneshot" ? injectKit(html, "", MEMORY_KIT) : html,
  replay: (roomId, script) => {
    if (!rooms.get(roomId)) throw new RoomError(404, "room not found");
    try { replay(roomId, script); } catch { throw new RoomError(400, "unknown script"); }
  },
};
// "Save to GitHub" uses the signed-in gh CLI: on with OVERHEAR_GITHUB=1, off with 0, else on if `gh auth status` passes.
// A room's own GitHub token wins (#52); without one, the server's signed-in gh if it has one.
const ghSaver = createGithubSaver();
deps.saveRepo = createRepoSave(rooms, built, (app) => {
  const token = vault.token(app.roomId, "github");
  if (token) return createApiSaver(token)(app);
  if (githubDefault) return ghSaver(app);
  throw new Error("Connect a GitHub account in Accounts first");
});
void githubEnabled(process.env).then((on) => { githubDefault = on; });
// #92: "Add a repo" reads it with the room's GitHub token when connected (anonymous otherwise) and maps it.
deps.repo = createRepoReader({ rooms, run, token: (roomId) => vault.token(roomId, "github"), onReady: proposeCurrent(rooms) });
const routes = createRoutes(deps);
function forget(roomId: string): void {
  store.drop(roomId); // first: if the disk refuses, nothing else is gone and the delete can be retried
  saved?.remove?.(roomId); // the built app's saved pages (#94), or a restart would serve it again; an in-flight publish saves nothing
  running.get(roomId)?.abort();
  for (const m of [apps, built, previews, running, jobs, history]) m.delete(roomId);
  for (const kind of KINDS) vault.disconnect(roomId, kind);
  for (const k of vault.view(roomId).appKeys) vault.removeAppKey(roomId, k.name);
  void memory?.forget(roomId); // its notes and drawings leave the team memory too (#95)
}
// Optional sign-in (#94, docs/accounts-signin.md): off unless OVERHEAR_SESSION_SECRET and a provider are set.
const auth = authFromEnv(process.env);
const authRoutes = createAuthRoutes(auth, rooms);
deps.signedIn = signedIn(auth);
const serveUi = createStatic();

/** Laptop-hosted apps: the live page and each exact version (one-shot pages get the kit as they are served). */
const pages = appPages({ apps, history }, oneshot, kitBase);
/** Sandboxed apps may only call their own one-shot data routes (and nothing at all if they are plain pages). */
const connectSrc = (roomId: string) => rooms.get(roomId)?.build.mode !== "oneshot" ? "'none'"
  : ["'self'", process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).origin : ""].filter(Boolean).join(" ");
const errorsPage = errorsRoute(errors);
const clientErrors = clientErrorsRoute(errors);
export const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  if (req.url?.split("?")[0] === "/api/health/errors") return errorsPage(req, res);
  if (req.url === "/api/client-errors") return clientErrors(req, res);
  if (/^\/apps\/[^/]+\/db\//.test(req.url ?? "")) return void dataRoutes(req, res);
  if (/^\/apps\/[^/]+\/secret\//.test(req.url ?? "")) return void secretRoutes(req, res);
  const app = req.method === "GET" ? /^\/apps\/([^/?#]+)\/(?:v\/(\d+)\/?)?(?:\?.*)?$/.exec(req.url ?? "") ?? /^\/apps\/([^/?#]+)(?:\?.*)?$/.exec(req.url ?? "") : null;
  const page = app && (app[2] ? pages.version(app[1], Number(app[2])) : pages.live(app[1]));
  if (app && page) {
    // Sandboxed: generated code runs in an opaque origin and cannot fetch or post to the room API.
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": `sandbox allow-scripts allow-forms allow-modals allow-popups; connect-src ${connectSrc(app[1])}; form-action 'none'` });
    return void res.end(page);
  }
  if (app) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); return void res.end("This app (or version) isn't built yet."); }
  if (!req.url?.startsWith("/api/") && req.method === "GET" && serveUi(req, res)) return;
  if (isAuthPath(req.url)) return void authRoutes(req, res);
  void routes(req, res);
});

if (import.meta.main) {
  server.on("error", (e) => { console.error("server failed to start:", e); process.exit(1); });
  startRetention(rooms, { also: () => sweepOrphanData(store, rooms) }); // hourly: deletes rooms quiet for longer than their retentionDays (docs/privacy.md)
  setInterval(listenClock(rooms, usage), 15_000).unref(); // #236: listening seconds per room (docs/usage.md)
  server.listen(port, () => {
    // Once serving, a demo must not die on one bad request or agent turn: log it and keep going.
    process.on("uncaughtException", (e) => errors.capture("server", e));
    process.on("unhandledRejection", (e) => errors.capture("server", e));
    console.log(`overhear server on :${port}`);
    // Write pending room saves before exiting.
    process.on("beforeExit", () => rooms.flush());
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { rooms.flush(); process.exit(0); });
  });
}
