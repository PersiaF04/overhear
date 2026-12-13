// /api/auth/* and /api/me* over HTTP, with a fake OAuth provider (never the real GitHub or Google).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { MyRoom, RoomState, User } from "../../src/shared/contract.ts";
import { authFromEnv, createAuthRoutes, type AuthRooms } from "./routes.ts";
import type { Fetch } from "./oauth.ts";

const ENV = { OVERHEAR_SESSION_SECRET: "x".repeat(32), OVERHEAR_GITHUB_CLIENT_ID: "id", OVERHEAR_GITHUB_CLIENT_SECRET: "secret" };
const fake: Fetch = async (url) => ({ ok: true, status: 200, json: async () =>
  url.includes("access_token") ? { access_token: "t" } : { id: 9, login: "ana", avatar_url: "https://a/9.png" } });
const room = (id: string, userId?: string): RoomState => ({ id, title: `Room ${id}`, hostId: "p1", lastActivityAt: id === "B" ? 50 : 10,
  participants: [{ id: "p1", name: "Ana", color: "", listening: false, muted: false, joinedAt: 1, ...(userId ? { userId } : {}) }] } as RoomState);

async function serve(t: TestContext, env: Record<string, string> = ENV, rooms: RoomState[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "overhear-auth-"));
  const unlinked: string[] = [];
  const store: AuthRooms = { ids: () => rooms.map((r) => r.id), get: (id) => rooms.find((r) => r.id === id), unlinkUser: (u) => void unlinked.push(u) };
  const auth = authFromEnv(env, join(dir, "users.json"), fake);
  const server = createServer(createAuthRoutes(auth, store, "http://localhost")).listen(0);
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const go = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: "manual", ...init });
  return { go, auth, unlinked, rooms };
}
/** Runs the whole sign-in through the fake provider; returns the session cookie. */
async function signIn(go: (p: string, i?: RequestInit) => Promise<Response>): Promise<string> {
  const start = await go("/api/auth/github/start?returnTo=/r/A");
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const cb = await go(`/api/auth/github/callback?code=c&state=${state}`, { headers: { cookie: start.headers.getSetCookie()[0].split(";")[0] } });
  assert.equal(cb.headers.get("location"), "/r/A");
  return cb.headers.getSetCookie()[1].split(";")[0];
}

test("off without env: no providers, /api/me is 401, start is 404", async (t) => {
  const { go } = await serve(t, {});
  assert.deepEqual(await (await go("/api/auth/providers")).json(), { providers: [] });
  assert.equal((await go("/api/me")).status, 401);
  assert.equal((await go("/api/auth/github/start")).status, 404);
  assert.equal(authFromEnv({ ...ENV, OVERHEAR_SESSION_SECRET: "short" }), undefined);
});

test("sign in, /me, tampered cookie, logout", async (t) => {
  const { go } = await serve(t);
  assert.deepEqual(await (await go("/api/auth/providers")).json(), { providers: ["github"] });
  const cookie = await signIn(go);
  const me = await (await go("/api/me", { headers: { cookie } })).json() as User;
  assert.deepEqual({ ...me, id: "" }, { id: "", name: "ana", avatarUrl: "https://a/9.png" });
  assert.equal((await go("/api/me", { headers: { cookie: cookie.slice(0, -2) + "xx" } })).status, 401);
  const out = await go("/api/auth/logout", { method: "POST", headers: { cookie } });
  assert.equal(out.status, 204);
  assert.match(out.headers.getSetCookie()[0], /^__Host-overhear_session=; Max-Age=0/);
  assert.equal((await go("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);
});

test("my rooms and my key: only rooms joined signed in, newest first; the key is the derived one", async (t) => {
  const rooms: RoomState[] = [];
  const { go, auth } = await serve(t, ENV, rooms);
  const cookie = await signIn(go);
  const uid = ((await (await go("/api/me", { headers: { cookie } })).json()) as User).id;
  rooms.push(room("A", uid), room("B", uid), room("C"));
  const mine = (await (await go("/api/me/rooms", { headers: { cookie } })).json()) as { rooms: MyRoom[] };
  assert.deepEqual(mine.rooms.map((r) => [r.roomId, r.host, r.participantId]), [["B", true, "p1"], ["A", true, "p1"]]);
  const key = await (await go("/api/me/rooms/A/key", { method: "POST", headers: { cookie } })).json();
  assert.deepEqual(key, { participantId: "p1", key: auth!.sessions.joinKey("A", "p1", uid) });
  assert.equal((await go("/api/me/rooms/C/key", { method: "POST", headers: { cookie } })).status, 404);
  assert.equal((await go("/api/me/rooms/A/key", { method: "POST" })).status, 401);
});

test("delete: removes the user, unlinks rooms, signs out", async (t) => {
  const { go, unlinked, auth } = await serve(t);
  const cookie = await signIn(go);
  const uid = ((await (await go("/api/me", { headers: { cookie } })).json()) as User).id;
  assert.equal((await go("/api/me", { method: "POST", headers: { cookie }, body: "{}" })).status, 400);
  const remove = auth!.users.remove;
  auth!.users.remove = () => { throw new Error("disk full"); };
  t.mock.method(console, "error", () => {});
  assert.equal((await go("/api/me", { method: "POST", headers: { cookie }, body: JSON.stringify({ delete: true }) })).status, 500);
  auth!.users.remove = remove;
  const del = await go("/api/me", { method: "POST", headers: { cookie }, body: JSON.stringify({ delete: true }) });
  assert.equal(del.status, 204);
  assert.deepEqual(unlinked, [uid]);
  assert.equal((await go("/api/me", { headers: { cookie } })).status, 401);
});
