import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";
import { createUsage } from "./usage.ts";
import { listenClock, siteLinks, trialFor, trialFromEnv } from "./trial.ts";
import { TRIAL_LIMIT_MESSAGE, TRIAL_LIMIT_SIGNED_IN_MESSAGE } from "../src/shared/contract.ts";

async function serve(deps: Partial<RouteDeps>, fn: (url: string) => Promise<void>) {
  const srv = createServer(createRoutes({ rooms: createRooms(), ...deps }));
  await new Promise<void>((ok) => srv.listen(0, ok));
  try { await fn(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`); } finally { srv.close(); }
}
const user = { id: "u1", key: () => "k" };

test("trial: a room started without sign-in is tagged trial; signed in or with the create token, it isn't", async () => {
  const rooms = createRooms();
  let who: typeof user | undefined;
  const tierOf = async (url: string, headers: Record<string, string> = {}) => {
    const { roomId } = await (await fetch(`${url}/api/rooms`, { method: "POST", headers, body: "{}" })).json() as { roomId: string };
    return rooms.get(roomId)!.tier;
  };
  await serve({ rooms, signedIn: () => who }, async (url) => {
    assert.equal(await tierOf(url), "trial");
    who = user;
    assert.equal(await tierOf(url), undefined);
  });
  await serve({ rooms, createToken: "owner" }, async (url) => {
    assert.equal(await tierOf(url, { "x-overhear-create-token": "owner" }), undefined);
  });
});

test("trial: the clock counts listening time only, in every room", () => {
  const rooms = createRooms(); const id = rooms.createRoom("T", "trial").id; const quiet = rooms.createRoom("Q").id;
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env: {} });
  let t = 0; const tick = listenClock(rooms, usage, () => t);
  const ana = rooms.join(id, "Ana");
  t += 60_000; tick(); // nobody listening: not counted
  assert.equal(usage.view(id).listenedSeconds, 0);
  rooms.setListening(id, ana.id, true);
  t += 15_000; tick(); t += 15_000; tick();
  rooms.setListening(id, ana.id, false);
  t += 15_000; tick();
  assert.equal(rooms.get(id)!.usage!.listenedSeconds, 30);
  assert.equal(usage.view(quiet).listenedSeconds, 0);
});

test("trial: site links come from env, http(s) only; GET /api/links serves them", async () => {
  assert.deepEqual(siteLinks({}), {});
  assert.deepEqual(siteLinks({ OVERHEAR_SITE_URL: "https://overhear.example/", OVERHEAR_PRICING_URL: "javascript:alert(1)" }), {
    site: "https://overhear.example", terms: "https://overhear.example/terms", privacy: "https://overhear.example/privacy",
    refund: "https://overhear.example/refund", pricing: "https://overhear.example/pricing",
  });
  assert.deepEqual(siteLinks({ OVERHEAR_PRICING_URL: "https://pay.example/plans" }), { pricing: "https://pay.example/plans" });
  const links = siteLinks({ OVERHEAR_SITE_URL: "https://overhear.example" });
  await serve({ links }, async (url) => assert.deepEqual(await (await fetch(`${url}/api/links`)).json(), links));
});

/** A trial room and a signed-in one, with the trial caps from env (1 min of listening for speed). */
function setup(env: Record<string, string> = {}) {
  const rooms = createRooms(); const limits = trialFromEnv(env);
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env, trial: (id) => trialFor(limits, rooms.get(id)) });
  const steer = usage.guardSteer({ change: (_r: string, _p: string, _t: string) => ({ status: "queued" }), decide: (_r: string, _c: string, _p: string, _d: "apply" | "reject") => {} });
  let t = 0; const tick = listenClock(rooms, usage, () => t);
  const trial = rooms.createRoom("T", "trial").id, signed = rooms.createRoom("S").id;
  const listen = (id: string, minutes: number) => {
    const p = rooms.join(id, "Ana"); rooms.setListening(id, p.id, true);
    for (let i = 0; i < minutes * 4; i++) { t += 15_000; tick(); }
    return p;
  };
  return { rooms, usage, steer, trial, signed, listen };
}
const refused = (fn: () => unknown) => { try { fn(); return undefined; } catch (e) { return e instanceof RoomError ? [e.status, e.message] : e; } };
const ON = { OVERHEAR_TRIAL_LIMITS: "on", OVERHEAR_TRIAL_LISTEN_MINUTES: "1" };

test("trial limits off (the default): trial rooms are counted, nothing is blocked", () => {
  const { rooms, usage, steer, trial, listen } = setup({ OVERHEAR_TRIAL_LISTEN_MINUTES: "1" });
  const p = listen(trial, 5);
  for (let i = 0; i < 3; i++) usage.startBuild(trial);
  for (let i = 0; i < 5; i++) steer.change(trial, p.id, "x");
  const u = rooms.get(trial)!.usage!;
  assert.deepEqual([u.listenedSeconds, u.builds, u.changes, u.trial, u.capped], [300, 3, 5, undefined, undefined]);
  assert.equal(rooms.get(trial)!.participants[0].listening, true);
});

test("trial limits on: listening stops at the limit and is refused; what the room made stays", async () => {
  const { rooms, usage, trial, listen } = setup(ON);
  const p = listen(trial, 0.5);
  rooms.addUtterance(trial, "Ana", "keep this", p.id);
  assert.deepEqual(rooms.get(trial)!.usage!.trial, { listenSeconds: 60, builds: 1, changes: 3 });
  listen(trial, 0.5);
  assert.equal(rooms.get(trial)!.usage!.capped, "trial");
  assert.ok(rooms.get(trial)!.participants.every((x) => !x.listening));
  assert.equal(rooms.get(trial)!.transcript[0].text, "keep this");
  rooms.update(trial, (r) => { for (const x of r.participants) x.consentedAt = 1; });
  await serve({ rooms, usage }, async (url) => {
    const post = (path: string, body: object) => fetch(`${url}/api/rooms/${trial}/${path}`,
      { method: "POST", headers: { "x-overhear-key": rooms.keyOf(p.id)! }, body: JSON.stringify({ participantId: p.id, ...body }) });
    for (const r of [await post("listening", { listening: true }), await post("utterances", { text: "more" })]) {
      assert.equal(r.status, 429);
      assert.deepEqual(await r.json(), { error: TRIAL_LIMIT_MESSAGE });
    }
    assert.equal((await post("listening", { listening: false })).status, 204);
  });
});

test("trial limits on: a second build and changes past the cap are refused with the trial line", () => {
  const { usage, steer, trial } = setup(ON);
  usage.startBuild(trial);
  assert.deepEqual(refused(() => usage.startBuild(trial)), [429, TRIAL_LIMIT_MESSAGE]);
  for (let i = 0; i < 3; i++) steer.change(trial, "host", "x");
  assert.deepEqual(refused(() => steer.change(trial, "host", "x")), [429, TRIAL_LIMIT_MESSAGE]);
  assert.deepEqual(refused(() => steer.decide(trial, "c", "host", "apply")), [429, TRIAL_LIMIT_MESSAGE]);
  assert.deepEqual([usage.view(trial).builds, usage.view(trial).changes], [1, 3]);
});

test("trial limits on: a signed-in room is never limited; someone signing in raises a trial room's caps a little", async () => {
  const { rooms, usage, steer, trial, signed, listen } = setup(ON);
  listen(signed, 5);
  for (let i = 0; i < 3; i++) usage.startBuild(signed);
  for (let i = 0; i < 5; i++) steer.change(signed, "host", "x");
  assert.equal(rooms.get(signed)!.participants[0].listening, true);
  assert.deepEqual([usage.view(signed).trial, usage.view(signed).capped], [undefined, undefined]);
  listen(trial, 1);
  assert.equal(rooms.get(trial)!.usage!.capped, "trial");
  await serve({ rooms, usage, signedIn: () => user }, async (url) => {
    await fetch(`${url}/api/rooms/${trial}/join`, { method: "POST", body: JSON.stringify({ name: "Ana" }) });
  });
  // 1 min, 1 build, 3 changes become 2 min, 2 builds, 6 changes: listening is open again, and a third build is refused.
  assert.deepEqual([rooms.get(trial)!.usage!.trial, rooms.get(trial)!.usage!.capped, rooms.get(trial)!.tier],
    [{ listenSeconds: 120, builds: 2, changes: 6 }, undefined, "trial"]);
  usage.startBuild(trial); usage.startBuild(trial);
  assert.deepEqual(refused(() => usage.startBuild(trial)), [429, TRIAL_LIMIT_SIGNED_IN_MESSAGE], "signing in again adds nothing more");
  listen(trial, 1);
  assert.equal(rooms.get(trial)!.usage!.capped, "trial");
});

test("trial: a guest who signs in after joining is linked by POST /link, raising the caps; their key becomes the account's", async () => {
  const { rooms, usage, trial, listen } = setup(ON);
  const ana = listen(trial, 1), guestKey = rooms.keyOf(ana.id)!;
  const bo = rooms.join(trial, "Bo"), voice = rooms.join(trial, "Voice 1", "shared-mic-speaker");
  assert.equal(rooms.get(trial)!.usage!.capped, "trial");
  assert.deepEqual(refused(() => usage.checkTrial(trial, "listenSeconds")), [429, TRIAL_LIMIT_MESSAGE], "a guest-only room: sign in");
  let who: typeof user | undefined;
  await serve({ rooms, usage, signedIn: () => who }, async (url) => {
    const link = (pid: string, key = rooms.keyOf(pid)!) => fetch(`${url}/api/rooms/${trial}/link`,
      { method: "POST", headers: { "x-overhear-key": key }, body: JSON.stringify({ participantId: pid }) });
    assert.equal((await link(ana.id)).status, 401, "not signed in");
    who = user;
    assert.equal((await link(ana.id, "wrong")).status, 403, "someone else's person");
    assert.equal((await link(voice.id)).status, 400, "a shared-mic voice");
    const r = await link(ana.id);
    assert.deepEqual(await r.json(), { participantId: ana.id, key: "k" });
    assert.deepEqual((await (await link(ana.id, "k")).json()), { participantId: ana.id, key: "k" }, "again: the same");
    assert.equal((await link(bo.id)).status, 409, "the account is already in this room as Ana");
  });
  assert.equal(rooms.get(trial)!.participants.find((p) => p.id === ana.id)!.userId, "u1");
  assert.deepEqual([rooms.keyMatches(ana.id, "k"), rooms.keyMatches(ana.id, guestKey)], [true, false]);
  assert.deepEqual([rooms.get(trial)!.usage!.trial?.listenSeconds, rooms.get(trial)!.usage!.capped], [120, undefined]);
});
