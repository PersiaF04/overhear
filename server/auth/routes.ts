// HTTP for sign-in (#94, docs/accounts-signin.md): /api/auth/* and /api/me*. Off (no providers) unless env configures it.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthProvider, MyRoom, RoomState } from "../../src/shared/contract.ts";
import { clientsFromEnv, createOAuth, type Fetch, type OAuth } from "./oauth.ts";
import { createSessions, type Sessions } from "./session.ts";
import { createUsers, type Users } from "./users.ts";
import { createEmailFlow, type EmailFlow, type Out } from "./emailFlow.ts";
import { createLimiter } from "./limiter.ts";
import { mailerFromEnv, type Mailer } from "./mail.ts";
import { createPasskeys, type Passkeys } from "./passkeys.ts";
import type { TextFetch } from "./password.ts";
import { clientAddress } from "../ops/errors.ts";

export interface AuthRooms {
  ids(): string[];
  get(roomId: string): RoomState | undefined;
  /** Drops userId from every participant linked to this user (they stay in the room as a guest). */
  unlinkUser?(userId: string): void;
  /** This user's participant in the room with their key, (re)registered so it works; undefined if they never joined signed in. */
  keyFor?(roomId: string, userId: string, key: (participantId: string) => string): { participantId: string; key: string } | undefined;
}
export interface Auth { sessions: Sessions; users: Users; oauth: OAuth; email?: EmailFlow; passkeys?: Passkeys }
/** For tests: the mailer, a breach-check fetch and a cheaper scrypt cost. */
export interface AuthTestHooks { mailer?: Mailer; http?: TextFetch; logN?: number }

/** Sign-in needs OVERHEAR_SESSION_SECRET and a way in: a provider, or email (a mailer, see mail.ts); otherwise undefined (sign-in hidden). */
export function authFromEnv(env: Record<string, string | undefined>, usersFile = "data/users.json", fetch?: Fetch, hooks: AuthTestHooks = {}): Auth | undefined {
  const clients = clientsFromEnv(env), secret = env.OVERHEAR_SESSION_SECRET ?? "", mailer = hooks.mailer ?? mailerFromEnv(env);
  if (!Object.keys(clients).length && !mailer) return undefined;
  if (secret.length < 32) { console.warn("auth: sign-in is off: set OVERHEAR_SESSION_SECRET (32+ characters)"); return undefined; }
  const sessions = createSessions(secret), users = createUsers(usersFile), limiter = createLimiter();
  const email = mailer && createEmailFlow({ users, sessions, mailer, limiter, http: hooks.http, logN: hooks.logN });
  // Passkeys are bound to the site's host name, so they need PUBLIC_URL. OVERHEAR_PASSKEYS=0 turns them off.
  const passkeys = env.PUBLIC_URL && env.OVERHEAR_PASSKEYS !== "0" ? createPasskeys({ users, sessions, publicUrl: env.PUBLIC_URL }) : undefined;
  return { sessions, users, oauth: createOAuth({ clients, sessions, users, fetch }), ...(email ? { email } : {}), ...(passkeys ? { passkeys } : {}) };
}

/** The signed-in user id, if the cookie checks, the account still exists and no password change has ended this session since. */
export function currentUser(auth: Auth | undefined, cookieHeader: string | undefined): string | undefined {
  const s = auth?.sessions.read(cookieHeader);
  return s && auth!.users.get(s.uid) && auth!.users.version(s.uid) === s.sv ? s.uid : undefined;
}

/** For RouteDeps.signedIn: the signed-in user on a request (a deleted account counts as a guest) and their key per room. */
export const signedIn = (auth: Auth | undefined) => (req: IncomingMessage) => {
  const uid = currentUser(auth, req.headers.cookie);
  if (!auth || !uid) return undefined;
  return { id: uid, key: (roomId: string, participantId: string) => auth.sessions.joinKey(roomId, participantId, uid) };
};

export const isAuthPath = (url = "") => /^\/api\/(auth\/|me(\/|$|\?))/.test(url);

function send(res: ServerResponse, status: number, data?: unknown, headers: Record<string, string | string[]> = {}): void {
  res.writeHead(status, { "cache-control": "no-store", ...(data === undefined ? {} : { "content-type": "application/json" }), ...headers });
  res.end(data === undefined ? undefined : JSON.stringify(data));
}
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 10_000) return {}; }
  try { const b = JSON.parse(raw || "{}"); return b && typeof b === "object" ? b : {}; } catch { return {}; }
}

export function createAuthRoutes(auth: Auth | undefined, rooms: AuthRooms, publicUrl = process.env.PUBLIC_URL) {
  const originOf = (req: IncomingMessage) => publicUrl?.replace(/\/+$/, "")
    || `${req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${req.headers.host ?? "localhost"}`;

  const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return "?"; } };

  function mine(userId: string): MyRoom[] {
    const out: MyRoom[] = [];
    for (const roomId of rooms.ids()) {
      const r = rooms.get(roomId), p = r?.participants.find((x) => x.userId === userId);
      if (r && p) out.push({ roomId, title: r.title, participantId: p.id, host: r.hostId === p.id, joinedAt: p.joinedAt, ...(r.lastActivityAt ? { lastActivityAt: r.lastActivityAt } : {}) });
    }
    return out.sort((a, b) => (b.lastActivityAt ?? b.joinedAt) - (a.lastActivityAt ?? a.joinedAt));
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try { await route(req, res); } catch (e) {
      console.error("auth:", e);
      if (res.headersSent) res.end(); else send(res, 500, { error: "Something went wrong. Try again." });
    }
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://x"), path = url.pathname, post = req.method === "POST";
    if (path === "/api/auth/providers" && req.method === "GET") return send(res, 200, { providers: auth?.oauth.providers() ?? [], ...(auth?.email ? { email: true } : {}), ...(auth?.passkeys ? { passkeys: true } : {}) });
    if (!auth) return send(res, path.startsWith("/api/me") ? 401 : 404, { error: path.startsWith("/api/me") ? "not signed in" : "sign-in is off on this server" });
    // Cookies are SameSite=Lax; also refuse a POST that says it comes from another site (host only: the dev proxy changes ports).
    if (post && req.headers.origin && hostOf(req.headers.origin) !== hostOf(originOf(req))) return send(res, 403, { error: "wrong origin" });
    // JSON only: a cross-site form can't send it without a CORS preflight, which this server never grants (login CSRF).
    if (post && /^\/api\/auth\/(email|password|login|passkey)/.test(path) && !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "send JSON" });
    const out = (r: Out) => send(res, r.status, r.body, r.cookies ? { "set-cookie": r.cookies } : {});
    if (auth.email && path === "/api/auth/email" && post) return out(await auth.email.sendLink(await body(req), clientAddress(req), originOf(req)));
    if (auth.email && path === "/api/auth/password" && req.method === "GET") return out(auth.email.peek(url.searchParams.get("token")));
    if (auth.email && path === "/api/auth/password" && post) return out(await auth.email.setPassword(await body(req), clientAddress(req)));
    if (auth.email && path === "/api/auth/login" && post) return out(await auth.email.login(await body(req), clientAddress(req)));
    if (auth.passkeys && path === "/api/auth/passkey/options" && post) return out(await auth.passkeys.loginOptions());
    if (auth.passkeys && path === "/api/auth/passkey" && post) return out(await auth.passkeys.login(await body(req), req.headers.cookie));
    const flow = /^\/api\/auth\/(github|google)\/(start|callback)$/.exec(path);
    if (flow && req.method === "GET") {
      const p = flow[1] as AuthProvider;
      if (flow[2] === "start") {
        const s = auth.oauth.start(p, url.searchParams.get("returnTo"), originOf(req));
        return s ? send(res, 302, undefined, { location: s.location, "set-cookie": s.cookie }) : send(res, 404, { error: `${p} sign-in isn't set up here` });
      }
      const r = await auth.oauth.callback(p, url.searchParams, req.headers.cookie, originOf(req));
      return send(res, 302, undefined, { location: r.location, "set-cookie": r.cookies });
    }
    if (path === "/api/auth/logout" && post) return send(res, 204, undefined, { "set-cookie": auth.sessions.clear() });
    const uid = currentUser(auth, req.headers.cookie), user = uid ? auth.users.get(uid) : undefined;
    if (!path.startsWith("/api/me")) return send(res, 404, { error: "not found" });
    if (!uid || !user) return send(res, 401, { error: "not signed in" });
    if (path === "/api/me" && req.method === "GET") return send(res, 200, user);
    if (path === "/api/me" && post) {
      if ((await body(req)).delete !== true) return send(res, 400, { error: "send { delete: true } to delete your account" });
      auth.users.remove(uid); // first: if the write fails, nothing has changed and a retry works
      rooms.unlinkUser?.(uid);
      return send(res, 204, undefined, { "set-cookie": auth.sessions.clear() });
    }
    if (path === "/api/me/rooms" && req.method === "GET") return send(res, 200, { rooms: mine(uid) });
    const pk = /^\/api\/me\/passkeys(?:\/(options)|\/([^/]+)\/(delete))?$/.exec(path);
    if (pk && auth.passkeys) {
      if (!pk[1] && !pk[2] && req.method === "GET") return out(auth.passkeys.list(uid));
      if (post && !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "send JSON" });
      if (pk[1] && post) return out(await auth.passkeys.addOptions(uid));
      if (pk[3] && post) return out(auth.passkeys.remove(uid, decodeURIComponent(pk[2])));
      if (!pk[1] && !pk[2] && post) return out(await auth.passkeys.add(uid, await body(req), req.headers.cookie));
    }
    const km = /^\/api\/me\/rooms\/([^/]+)\/key$/.exec(path);
    if (km && post) {
      const derive = (pid: string) => auth.sessions.joinKey(km[1], pid, uid);
      const p = rooms.get(km[1])?.participants.find((x) => x.userId === uid);
      const out = rooms.keyFor ? rooms.keyFor(km[1], uid, derive) : p && { participantId: p.id, key: derive(p.id) };
      return out ? send(res, 200, out) : send(res, 404, { error: "you haven't joined that room signed in" });
    }
    send(res, 404, { error: "not found" });
  }
}
