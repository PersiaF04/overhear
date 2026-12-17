// HTTP routes for every API entry in src/shared/contract.ts. JSON in, JSON out, SSE for state.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AccountKind, EngineMode, ExportedIssue, Participant, Recap, RoomState, SiteLinks } from "../src/shared/contract.ts";
import { KINDS, type Vault } from "./accounts.ts";
import { RoomError, type Rooms } from "./room.ts";
import { exportRoom, mustConsent, privacyActions } from "./privacy.ts";
import { toMarkdown, withOrigin } from "./recap/recap.ts";
import { engineFor, isEngine } from "./engine.ts";

/** What browsers get: the room with the engine it actually runs (its own choice, else the server default), so lean rooms can show it. */
const forClient = (s: RoomState): RoomState => ({ ...s, engine: engineFor(s) });
import { audioType } from "./tts.ts";

export type Replay = (roomId: string, script: string) => void | Promise<void>;

export interface RouteDeps {
  rooms: Rooms;
  /** Injected by the replay lane; read at request time so it can be set after startup. */
  replay?: Replay;
  /** Injected by index.ts: builds and deploys a sample app; runs in the background. */
  build?: (roomId: string, opts?: { mode?: "page" | "oneshot" }) => Promise<void>;
  /** Injected by index.ts when gh is signed in: saves the live app to a new GitHub repo; runs in the background. */
  saveRepo?: (roomId: string) => Promise<void>;
  /** Injected by index.ts: speaks a line with ElevenLabs or the local sidecar (null when neither is available). */
  speak?: (text: string) => Promise<Buffer | null>;
  /** Per-room accounts (#52); absent = the routes answer 501. */
  vault?: Vault;
  /** The half-written (or finished) page per room, for GET /api/rooms/:id/build/preview. */
  previews?: Map<string, string>;
  /** Adjusts a preview before it is served (one shot: adds the in-memory kit). */
  previewPage?: (roomId: string, html: string) => string;
  /** Injected by index.ts: "Change something…" and Undo for the build (docs/build-steering.md). */
  steer?: {
    change(roomId: string, participantId: string, text: string): unknown;
    decide(roomId: string, changeId: string, participantId: string, decision: "apply" | "reject"): void;
    undo(roomId: string, participantId: string): void;
  };
  /** #120: per-room caps; absent = POST /limits answers 501. */
  usage?: { setLimits(roomId: string, want: { runs?: number; builds?: number }): unknown;
    /** #236: the trial's 429 once its listening time is used up; refresh re-publishes the caps after a signed-in join. */
    checkTrial?(roomId: string, what: "listenSeconds"): void; refresh?(roomId: string): void };
  /** #92: reads and maps an existing GitHub repo for the room (server/repo/reader.ts). */
  repo?: { add(roomId: string, url: string): Promise<void>; remove(roomId: string): void };
  heartbeatMs?: number;
  /** OVERHEAR_CREATE_TOKEN (docs/hosting.md): when set, starting a room needs it in the x-overhear-create-token header. */
  createToken?: string;
  /** #94: who is signed in on this request (server/auth/routes.ts); absent or undefined = a guest. */
  signedIn?: (req: IncomingMessage) => { id: string; key(roomId: string, participantId: string): string } | undefined;
  /** #121: the room's recap (server/recap/recap.ts). */
  recap?: (roomId: string) => Promise<Recap | undefined>;
  /** #121: todos to GitHub issues (server/recap/issues.ts). */
  exportIssues?: (roomId: string, repo: string, todoIds?: string[]) => Promise<ExportedIssue[]>;
  /** #236: GET /api/links (server/trial.ts siteLinks); absent = {}. */
  links?: SiteLinks;
  /** #122: the landing page's waitlist (server/waitlist.ts); absent = 404. */
  waitlist?: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Constant-time compare of a header with a secret (hashing first makes the lengths equal). */
const sameSecret = (got: unknown, want: string) => typeof got === "string" && timingSafeEqual(digest(got), digest(want));

type Handler = (roomId: string, body: Record<string, unknown>, res: ServerResponse, extra: string, req: IncomingMessage) => unknown;

function send(res: ServerResponse, status: number, data?: unknown): void {
  if (data === undefined) { res.writeHead(status); res.end(); return; }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  req.setEncoding("utf8");
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new RoomError(413, "body too large");
  }
  if (!raw.trim()) return {};
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new RoomError(400, "invalid JSON"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new RoomError(400, "body must be an object");
  return data as Record<string, unknown>;
}

function str(body: Record<string, unknown>, key: string, max = 2000): string {
  const v = body[key];
  if (typeof v !== "string" || !v.trim()) throw new RoomError(400, `${key} is required`);
  return v.trim().slice(0, max);
}

export function createRoutes(deps: RouteDeps) {
  const { rooms } = deps;
  /** Host-only routes (the key check in readAs already proved who is asking). */
  const host = (id: string, b: Record<string, unknown>) => {
    if (rooms.get(id)!.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can connect accounts");
  };
  const heartbeatMs = deps.heartbeatMs ?? 15_000;
  const privacy = privacyActions(rooms, (b) => str(b, "participantId"));
  /** #224: the host picks the room's pipeline (docs/lean-mode.md). */
  const engineAsked = (id: string, b: Record<string, unknown>) => {
    if (rooms.get(id)!.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can change the engine");
    const engine = b.engine;
    if (!isEngine(engine)) throw new RoomError(400, "engine must be ai or lean");
    return engine;
  };
  const setEngine = (id: string, engine: EngineMode) => rooms.update(id, (room) => { room.engine = engine; });

  const post: Record<string, Handler> = {
    join: (id, b, _res, _extra, req) => {
      if (b.kind !== undefined && b.kind !== "person" && b.kind !== "shared-mic-speaker") throw new RoomError(400, "kind must be person or shared-mic-speaker");
      const u = deps.signedIn?.(req);
      const p = rooms.join(id, str(b, "name", 40), b.kind as Participant["kind"], u && { id: u.id, key: (pid) => u.key(id, pid) });
      if (u) deps.usage?.refresh?.(id); // someone signed in raises the trial caps a little (server/trial.ts trialFor)
      return { ...p, key: rooms.keyOf(p.id) };
    },
    /** #236: signed in after joining as a guest (readAs proved the participant's key): link them, raising the trial caps. */
    link: (id, b, _res, _extra, req) => {
      const u = deps.signedIn?.(req);
      if (!u) throw new RoomError(401, "Sign in first.");
      const out = rooms.linkUser(id, str(b, "participantId"), { id: u.id, key: (pid) => u.key(id, pid) });
      deps.usage?.refresh?.(id);
      return out;
    },
    listening: (id, b, res) => {
      if (typeof b.listening !== "boolean") throw new RoomError(400, "listening must be a boolean");
      if (b.listening) { mustConsent(rooms.get(id)!, str(b, "participantId")); deps.usage?.checkTrial?.(id, "listenSeconds"); }
      if (b.deviceId !== undefined && typeof b.deviceId !== "string") throw new RoomError(400, "deviceId must be a string");
      rooms.setListening(id, str(b, "participantId"), b.listening, b.deviceId === undefined ? undefined : str(b, "deviceId", 64));
      send(res, 204);
    },
    utterances: (id, b) => {
      const pid = str(b, "participantId");
      const p = rooms.get(id)?.participants.find((x) => x.id === pid);
      if (!p) throw new RoomError(400, "unknown participant");
      mustConsent(rooms.get(id)!, p.id);
      deps.usage?.checkTrial?.(id, "listenSeconds");
      return rooms.addUtterance(id, p.name, str(b, "text"), p.id);
    },
    settings: (id, b, res) => {
      if (b.approvalMode !== "host" && b.approvalMode !== "everyone") throw new RoomError(400, "approvalMode must be host or everyone");
      rooms.setApprovalMode(id, str(b, "participantId"), b.approvalMode);
      send(res, 204);
    },
    mute: (id, b, res) => {
      if (typeof b.muted !== "boolean") throw new RoomError(400, "muted must be true or false");
      rooms.setMuted(id, str(b, "participantId"), str(b, "targetId"), b.muted);
      send(res, 204);
    },
    nudge: (id, b, res) => {
      // Members only (readAs already checked the key): a nudge runs every agent, possibly on the room's own AI key.
      if (!rooms.get(id)!.participants.some((p) => p.id === str(b, "participantId"))) throw new RoomError(403, "join the room first");
      // Say when the nudge goes nowhere, so the Demo menu can tell the user (#23).
      const agents = rooms.getCoordinator();
      if (!agents) throw new RoomError(503, "the agents are off on this server");
      if (agents.nudge(id) === false) throw new RoomError(409, "a replay is playing; the agents wait until it ends");
      send(res, 202);
    },
    replay: async (id, b, res) => {
      const script = str(b, "script");
      if (!deps.replay) throw new RoomError(501, "replay not available");
      // #224: the same conversation through either pipeline. Checked first, set only once the script is known,
      // before its first (timer-scheduled) step plays.
      const engine = b.engine !== undefined ? engineAsked(id, b) : undefined;
      await deps.replay(id, script);
      if (engine) setEngine(id, engine);
      send(res, 202);
    },
    build: (id, b, res) => {
      const room = rooms.get(id)!;
      if (room.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can build");
      if (room.build.status === "building" || room.build.status === "deploying") throw new RoomError(409, "a build is already running");
      if (room.build.repoSaving) throw new RoomError(409, "wait for Save to GitHub to finish");
      if (!deps.build) throw new RoomError(501, "build not available");
      deps.build(id, { mode: b.mode === "oneshot" ? "oneshot" : "page" }).catch((e) => console.error("build failed:", e));
      send(res, 202);
    },
    saveRepo: (id, b, res) => {
      const room = rooms.get(id)!;
      if (room.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can save to GitHub");
      if (room.build.status !== "live") throw new RoomError(409, "build and deploy the app first");
      if (room.build.repoSaving) throw new RoomError(409, "already saving to GitHub");
      if (!deps.saveRepo) throw new RoomError(501, "GitHub saving not available");
      deps.saveRepo(id).catch((e) => console.error("save to GitHub failed:", e));
      send(res, 202);
    },
    tts: async (id, b, res) => {
      const room = rooms.get(id)!;
      // Members only, so a public link can't spend the ElevenLabs credits.
      if (!room.participants.some((p) => p.id === str(b, "participantId"))) throw new RoomError(403, "join the room first");
      const text = str(b, "text").trim().slice(0, 300);
      if (!text) throw new RoomError(400, "text is required");
      const audio = deps.speak ? await deps.speak(text) : null;
      if (!audio) throw new RoomError(501, "voice not configured");
      res.writeHead(200, { "content-type": audioType(audio), "content-length": audio.length, "cache-control": "no-store" });
      res.end(audio);
    },
    accounts: async (id, b, res) => {
      host(id, b);
      if (!deps.vault) throw new RoomError(501, "accounts not available");
      const kind = b.kind as AccountKind;
      if (!KINDS.includes(kind)) throw new RoomError(400, "kind must be vercel, github or anthropic");
      if (b.remove === true) { deps.vault.disconnect(id, kind); return send(res, 204); }
      return deps.vault.connect(id, kind, str(b, "token", Infinity)); // full value: the vault rejects oversize, never truncates
    },
    appkeys: (id, b, res) => {
      host(id, b);
      if (!deps.vault) throw new RoomError(501, "accounts not available");
      // Full strings: truncating could save a cut-down key or remove a different one (Devin Review).
      const name = str(b, "name", Infinity);
      if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) throw new RoomError(400, "Name it in capitals, like OPENAI_API_KEY.");
      if (b.remove === true) { deps.vault.removeAppKey(id, name); return send(res, 204); }
      return deps.vault.addAppKey(id, { name, host: str(b, "host", Infinity),
        header: typeof b.header === "string" ? b.header : undefined, value: str(b, "value", Infinity) });
    },
    consent: (id, b, res) => { privacy.consent(id, b); send(res, 204); },
    privacy: (id, b, res) => { privacy.privacy(id, b); send(res, 204); },
    delete: (id, b, res) => { privacy.delete(id, b); send(res, 204); },
    engine: (id, b, res) => { setEngine(id, engineAsked(id, b)); send(res, 204); },
    limits: (id, b) => {
      if (rooms.get(id)!.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can change the limits");
      if (!deps.usage) throw new RoomError(501, "limits not available");
      const n = (k: string) => b[k] === undefined ? undefined : typeof b[k] === "number" ? b[k] : NaN;
      return deps.usage.setLimits(id, { runs: n("runs"), builds: n("builds") });
    },
    repo: (id, b, res) => {
      if (rooms.get(id)!.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can add a repo");
      if (!deps.repo) throw new RoomError(501, "adding a repo isn't available");
      if (b.remove === true) { deps.repo.remove(id); return send(res, 204); }
      deps.repo.add(id, str(b, "url", 300)).catch((e) => console.error("repo read failed:", e));
      send(res, 202);
    },
    vote: (id, b, _res, proposalId) => {
      if (b.vote !== "approve" && b.vote !== "reject") throw new RoomError(400, "vote must be approve or reject");
      return rooms.vote(id, proposalId, str(b, "participantId"), b.vote);
    },
  };

  /** Reads the body; a participantId that is in the room must come with that person's key (#54). */
  async function readAs(req: IncomingMessage, roomId: string): Promise<Record<string, unknown>> {
    const b = await readJson(req);
    // Same normalisation as str(), so " hostId " can't skip the check and still match later.
    const pid = typeof b.participantId === "string" ? b.participantId.trim() : undefined;
    if (pid && rooms.get(roomId)?.participants.some((p) => p.id === pid)) {
      const key = req.headers["x-overhear-key"];
      if (!rooms.keyMatches(pid, typeof key === "string" ? key : undefined)) throw new RoomError(403, "this browser isn't signed in as that person; join the room again");
    }
    return b;
  }

  const streams = new Map<string, number>();

  /** Optional ?participantId= ties the stream to a person: when their last stream closes they stop listening.
   * Optional &deviceId= (#189): when this stream closes, that device stops listening even if another device stays. */
  function events(req: IncomingMessage, res: ServerResponse, roomId: string, pid: string | null, device: string | null): void {
    // no-transform + x-accel-buffering ask proxies not to compress or buffer; the UI also polls if the stream stalls.
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", connection: "keep-alive" });
    const push = (s: RoomState) => res.write(`event: state\ndata: ${JSON.stringify(forClient(s))}\n\n`);
    push(rooms.get(roomId)!);
    // #119: a deleted room tells its streams, then closes them.
    const unsubscribe = rooms.subscribe(roomId, push, () => { res.write("event: deleted\ndata: {}\n\n"); res.end(); done(); });
    const beat = setInterval(() => res.write(": hb\n\n"), heartbeatMs);
    const key = pid && rooms.get(roomId)?.participants.some((p) => p.id === pid) ? `${roomId}/${pid}` : "";
    if (key) streams.set(key, (streams.get(key) ?? 0) + 1);
    let closed = false;
    const done = () => {
      if (closed) return;
      closed = true;
      clearInterval(beat);
      unsubscribe();
      if (!key) return;
      if (device && rooms.get(roomId)?.participants.some((p) => p.id === pid)) rooms.dropDevice(roomId, pid!, device.slice(0, 64));
      const left = streams.get(key)! - 1;
      if (left > 0) return void streams.set(key, left);
      streams.delete(key);
      if (rooms.get(roomId)?.participants.find((p) => p.id === pid)?.listening) rooms.setListening(roomId, pid!, false);
    };
    req.on("close", done);
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname;
      if (path === "/api/waitlist" && deps.waitlist) return await deps.waitlist(req, res);
      if (path === "/api/links" && req.method === "GET") return send(res, 200, deps.links ?? {});
      if (path === "/api/rooms" && req.method === "POST") {
        if (deps.createToken && !sameSecret(req.headers["x-overhear-create-token"], deps.createToken)) {
          throw new RoomError(403, "Only this server's owner can start rooms here. Ask them for a room link.");
        }
        const b = await readJson(req);
        const title = typeof b.title === "string" ? b.title.slice(0, 80) : undefined;
        // #236: started by someone not signed in = a free-trial room. The create token is the server owner's, so not a trial.
        const created = rooms.createRoom(title, deps.createToken || deps.signedIn?.(req) ? undefined : "trial");
        if (deps.vault) rooms.setAccounts(created.id, deps.vault.view(created.id));
        return send(res, 201, { roomId: created.id });
      }
      const pm = /^\/api\/rooms\/([^/]+)\/build\/preview$/.exec(path);
      if (pm && req.method === "GET") {
        const html = deps.previews?.get(pm[1]);
        if (!html) return send(res, 204);
        // The page is model-written: sandbox it even if someone opens the URL directly.
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "sandbox allow-scripts", "cache-control": "no-store" });
        return void res.end(deps.previewPage ? deps.previewPage(pm[1], html) : html);
      }
      const nm = /^\/api\/rooms\/([^/]+)\/notes\/([^/]+)$/.exec(path);
      if (nm && req.method === "POST") {
        if (!rooms.get(nm[1])) return send(res, 404, { error: "room not found" });
        const b = await readAs(req, nm[1]);
        const kinds = ["idea", "decision", "question", "todo", "flag"], prios = ["high", "normal", "low"];
        if (b.kind !== undefined && !kinds.includes(b.kind as string)) throw new RoomError(400, "unknown kind");
        if (b.priority !== undefined && !prios.includes(b.priority as string)) throw new RoomError(400, "priority must be high, normal or low");
        const note = rooms.editNote(nm[1], nm[2], str(b, "participantId"), {
          text: b.text === undefined ? undefined : str(b, "text", 500), kind: b.kind as never, priority: b.priority as never, remove: b.remove === true,
        });
        return note ? send(res, 200, note) : send(res, 204);
      }
      const cm = /^\/api\/rooms\/([^/]+)\/speakers\/([^/]+)\/claim$/.exec(path);
      if (cm && req.method === "POST") {
        if (!rooms.get(cm[1])) return send(res, 404, { error: "room not found" });
        const b = await readAs(req, cm[1]);
        const remove = b.remove === true;
        const speaker = rooms.claimSpeaker(cm[1], str(b, "participantId"), cm[2], remove, b.voiceConsent === true);
        return remove ? send(res, 204) : send(res, 200, speaker);
      }
      const vm = /^\/api\/rooms\/([^/]+)\/voice-matching$/.exec(path);
      if (vm && req.method === "POST") { // #163: the host's voice matching switch
        if (!rooms.get(vm[1])) return send(res, 404, { error: "room not found" });
        const b = await readAs(req, vm[1]);
        if (typeof b.on !== "boolean") throw new RoomError(400, "on must be true or false");
        rooms.setVoiceMatching(vm[1], str(b, "participantId"), b.on);
        return send(res, 204);
      }
      const rm = /^\/api\/rooms\/([^/]+)\/recap$/.exec(path);
      if (rm && req.method === "GET") {
        const pid = url.searchParams.get("participantId") ?? "", key = req.headers["x-overhear-key"];
        if (!rooms.get(rm[1])) return send(res, 404, { error: "room not found" });
        if (!rooms.get(rm[1])!.participants.some((p) => p.id === pid) || !rooms.keyMatches(pid, typeof key === "string" ? key : undefined)) {
          return send(res, 403, { error: "join the room first" });
        }
        const made = await deps.recap?.(rm[1]);
        const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
        const recap = made && withOrigin(made, process.env.PUBLIC_URL || `${proto}://${req.headers.host ?? "localhost"}`);
        if (!recap) return send(res, 501, { error: "recap not available" });
        if (url.searchParams.get("format") !== "md") return send(res, 200, recap);
        res.writeHead(200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" });
        return void res.end(toMarkdown(recap));
      }
      const xm = /^\/api\/rooms\/([^/]+)\/export\/github-issues$/.exec(path);
      if (xm && req.method === "POST") {
        if (!rooms.get(xm[1])) return send(res, 404, { error: "room not found" });
        const b = await readAs(req, xm[1]);
        if (rooms.get(xm[1])!.hostId !== str(b, "participantId")) throw new RoomError(403, "only the host can export");
        if (b.todoIds !== undefined && !(Array.isArray(b.todoIds) && b.todoIds.every((x) => typeof x === "string"))) throw new RoomError(400, "todoIds must be a list of note ids");
        if (!deps.exportIssues) return send(res, 501, { error: "export not available" });
        return send(res, 200, { issues: await deps.exportIssues(xm[1], str(b, "repo", 200), b.todoIds as string[] | undefined) });
      }
      const sm = /^\/api\/rooms\/([^/]+)\/build\/(change|undo)(?:\/([^/]+))?$/.exec(path);
      if (sm && req.method === "POST") {
        const [, sid, what, changeId] = sm;
        if (!rooms.get(sid)) return send(res, 404, { error: "room not found" });
        if (!deps.steer) return send(res, 501, { error: "steering not available" });
        const b = await readAs(req, sid);
        if (what === "undo" && !changeId) { deps.steer.undo(sid, str(b, "participantId")); return send(res, 202); }
        if (what === "change" && !changeId) return send(res, 201, deps.steer.change(sid, str(b, "participantId"), str(b, "text", 300)));
        if (what === "change" && changeId) {
          if (b.decision !== "apply" && b.decision !== "reject") throw new RoomError(400, "decision must be apply or reject");
          deps.steer.decide(sid, changeId, str(b, "participantId"), b.decision);
          return send(res, 202);
        }
        return send(res, 404, { error: "not found" });
      }
      const m = /^\/api\/rooms\/([^/]+)(?:\/(\w+)(?:\/([^/]+)\/(vote)|\/(github))?)?$/.exec(path);
      if (!m) return send(res, 404, { error: "not found" });
      const [, roomId, section, proposalId, voteSeg, ghSeg] = m;
      const state = rooms.get(roomId);
      if (!state) return send(res, 404, { error: "room not found" });
      if (req.method === "GET" && !section) return send(res, 200, forClient(state));
      if (req.method === "GET" && section === "export") {
        const hk = req.headers["x-overhear-key"];
        const room = exportRoom(rooms, roomId, url.searchParams.get("participantId"), typeof hk === "string" ? hk : url.searchParams.get("key") ?? undefined);
        res.writeHead(200, { "content-type": "application/json", "content-disposition": `attachment; filename="overhear-${roomId}.json"`, "cache-control": "no-store" });
        return void res.end(JSON.stringify(room, null, 2));
      }
      if (req.method === "GET" && section === "events") return events(req, res, roomId, url.searchParams.get("participantId"), url.searchParams.get("deviceId"));
      const key = voteSeg ? (section === "proposals" ? "vote" : "") : ghSeg ? (section === "build" ? "saveRepo" : "")
        : section === "vote" || section === "saveRepo" ? "" : section;
      const h = req.method === "POST" && key && Object.hasOwn(post, key) ? post[key] : undefined;
      if (!h) return send(res, 404, { error: "not found" });
      const out = await h(roomId, await readAs(req, roomId), res, proposalId ?? "", req);
      if (!res.headersSent) send(res, 200, out);
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      if (err instanceof RoomError) return send(res, err.status, { error: err.message });
      console.error(err);
      send(res, 500, { error: "internal error" });
    }
  };
}
