import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms, RoomError } from "./room.ts";
import { addLine, callerOf, createDailyCap, createUsage } from "./usage.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRoutes } from "./routes.ts";

function setup(env: Record<string, string> = { OVERHEAR_MAX_RUNS_PER_ROOM: "3", OVERHEAR_MAX_BUILDS_PER_ROOM: "2" }) {
  const rooms = createRooms(); const r = rooms.createRoom("U"); let own = false;
  rooms.update(r.id, (x) => { x.engine = "ai"; }); // full mode, whatever OVERHEAR_ENGINE the shell has
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => own, env });
  const calls: string[] = [];
  const run = usage.wrap(async (i) => { calls.push(i.prompt); return "four"; });
  return { rooms, id: r.id, usage, run, calls, useOwnKey: () => { own = true; usage.refresh(r.id); } };
}
const status = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof RoomError ? [e.status, e.message] : e; } };

test("usage: counts runs and chars per room, then refuses once out of runs", async () => {
  const { rooms, id, run, calls } = setup();
  await run({ system: "ab", prompt: "cde", timeoutMs: 1, roomId: id });
  const line = { agent: "other", engine: "ai", runs: 1, skipped: 0, inputChars: 5, outputChars: 4, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  assert.deepEqual(rooms.get(id)!.usage, { runs: 1, builds: 0, changes: 0, inputChars: 5, outputChars: 4, listenedSeconds: 0, limits: { runs: 3, builds: 2 }, byAgent: [line] });
  await run({ system: "", prompt: "x", timeoutMs: 1, roomId: id }); await run({ system: "", prompt: "y", timeoutMs: 1, roomId: id });
  assert.equal(rooms.get(id)!.usage!.capped, "runs");
  await assert.rejects(run({ system: "", prompt: "z", timeoutMs: 1, roomId: id }), { status: 429 });
  assert.equal(calls.length, 3);
  await run({ system: "", prompt: "no room", timeoutMs: 1 }); // calls without a room are not counted
});

test("usage: builds cap with a plain-words message; own key raises it", () => {
  const { rooms, id, usage, useOwnKey } = setup();
  usage.startBuild(id); usage.startBuild(id);
  assert.equal(rooms.get(id)!.usage!.capped, "builds");
  assert.deepEqual(status(() => usage.startBuild(id)),
    [429, "This room has used its 2 builds. The host can connect their own Anthropic key in Accounts to keep going."]);
  useOwnKey();
  assert.deepEqual(rooms.get(id)!.usage!.limits, { runs: 30, builds: 20 });
  assert.equal(rooms.get(id)!.usage!.capped, undefined);
  usage.startBuild(id);
  assert.equal(rooms.get(id)!.usage!.builds, 3);
});

test("usage: the host may lower caps, never above the max", () => {
  const { rooms, id, usage, useOwnKey } = setup();
  assert.deepEqual(usage.setLimits(id, { builds: 1 }).limits, { runs: 3, builds: 1 });
  usage.startBuild(id);
  assert.deepEqual(status(() => usage.startBuild(id)), [429, "This room has used its 1 builds. The host can raise the room's limit to keep going."]);
  assert.equal((status(() => usage.setLimits(id, { runs: 4 })) as unknown[])[0], 400);
  assert.equal((status(() => usage.setLimits(id, { runs: 0 })) as unknown[])[0], 400);
  useOwnKey();
  assert.deepEqual(usage.setLimits(id, { runs: 25 }).limits, { runs: 25, builds: 1 });
  assert.equal(rooms.get(id)!.usage!.limits.runs, 25);
});

test("usage: changes count when they apply; capped agents stop quietly", async () => {
  const { rooms, id, usage, run } = setup();
  const steer = usage.guardSteer({
    change: (_r: string, p: string, _t: string) => ({ status: p === "host" ? "queued" : "suggested" }),
    decide: (_r: string, _c: string, _p: string, _d: "apply" | "reject") => {},
  });
  steer.change(id, "guest", "x"); assert.equal(usage.view(id).changes, 0);
  steer.change(id, "host", "x"); steer.decide(id, "c", "host", "apply");
  assert.equal(usage.view(id).changes, 2);
  let heard = 0;
  const agents = usage.guardAgents({ onUtterance: () => { heard++; }, nudge: () => { heard++; } });
  for (const p of ["a", "b", "c"]) await run({ system: "", prompt: p, timeoutMs: 1, roomId: id });
  agents.onUtterance(id, rooms.addUtterance(id, "Ana", "hello")); assert.equal(agents.nudge(id), true);
  assert.equal(heard, 0);
  assert.equal((status(() => steer.change(id, "host", "y")) as unknown[])[0], 429);
});

test("POST /limits: host only, plain-words 400 above the max", async () => {
  const { rooms, id, usage } = setup();
  const host = rooms.join(id, "Ana"); const guest = rooms.join(id, "Bo");
  const srv = createServer(createRoutes({ rooms, usage }));
  await new Promise<void>((ok) => srv.listen(0, ok));
  const post = (p: { id: string }, body: object) => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms/${id}/limits`,
    { method: "POST", headers: { "x-overhear-key": rooms.keyOf(p.id)! }, body: JSON.stringify({ participantId: p.id, ...body }) });
  try {
    assert.equal((await post(guest, { runs: 1 })).status, 403);
    assert.equal((await post(host, { runs: "2" })).status, 400);
    assert.match(((await (await post(host, { runs: 9 })).json()) as { error: string }).error, /at most 3 AI runs per room/);
    assert.deepEqual(((await (await post(host, { runs: 2 })).json()) as { limits: unknown }).limits, { runs: 2, builds: 2 });
  } finally { srv.close(); }
});

test("usage: partial limit edits keep the other cap; a build cap stops agents and changes; queued runs recheck", async () => {
  const { rooms, id, usage } = setup();
  usage.setLimits(id, { runs: 2 }); usage.setLimits(id, { builds: 1 });
  assert.deepEqual(usage.view(id).limits, { runs: 2, builds: 1 });
  usage.startBuild(id);
  let heard = 0;
  usage.guardAgents({ onUtterance: () => { heard++; }, nudge: () => { heard++; } }).nudge(id);
  assert.equal(heard, 0);
  const steer = usage.guardSteer({ change: (_r: string, _p: string, _t: string) => ({}), decide: (_r: string, _c: string, _p: string, _d: "apply" | "reject") => {} });
  assert.equal((status(() => steer.change(id, "host", "x")) as unknown[])[0], 429);
  // Admitted on the room's own key, then the key goes while the run waits: refused, not billed to the server.
  const r2 = rooms.createRoom("K").id; let own = true;
  const u2 = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => own, env: { OVERHEAR_MAX_RUNS_PER_ROOM: "1" } });
  const run = u2.wrap(u2.recheck(async () => "ok"));
  await run({ system: "", prompt: "a", timeoutMs: 1, roomId: r2 });
  let release!: () => void; const gate = new Promise<void>((ok) => { release = ok; });
  const queued = u2.wrap(async (i) => { await gate; return u2.recheck(async () => "billed")(i); })({ system: "", prompt: "b", timeoutMs: 1, roomId: r2 });
  own = false; release();
  await assert.rejects(queued, { status: 429 });
});

test("daily cap: unset is off, 0 means none, a typo stops the server; a new UTC day starts again", () => {
  const off = createDailyCap({});
  assert.equal(Array.from({ length: 1000 }, () => off.take()).filter(Boolean).length, 0);
  assert.equal(createDailyCap({ OVERHEAR_MAX_RUNS_PER_DAY: "0" }).take()?.status, 429);
  for (const bad of ["-1", "1.5", "ten"]) assert.throws(() => createDailyCap({ OVERHEAR_MAX_RUNS_PER_DAY: bad }), /whole number of 0 or more/);
  let t = Date.UTC(2026, 11, 13, 23, 0);
  const cap = createDailyCap({ OVERHEAR_MAX_RUNS_PER_DAY: "2" }, () => t);
  assert.equal(cap.take(), undefined);
  assert.equal(cap.check(), undefined); // checking doesn't count
  assert.equal(cap.take(), undefined);
  const err = cap.take();
  assert.ok(err instanceof RoomError);
  assert.equal(err.status, 429);
  assert.match(err.message, /2 AI runs for today/);
  t += 2 * 3600_000;
  assert.equal(cap.take(), undefined);
});

test("usage: a run the daily cap refused gives the room its run back, so the room works after the reset", async () => {
  const rooms = createRooms(); const id = rooms.createRoom("U").id;
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env: { OVERHEAR_MAX_RUNS_PER_ROOM: "1" } });
  let t = Date.UTC(2026, 11, 13, 12); const cap = createDailyCap({ OVERHEAR_MAX_RUNS_PER_DAY: "0" }, () => t);
  const run = usage.wrap(async () => { const over = cap.take(); if (over) throw over; return "ok"; });
  await assert.rejects(run({ system: "s", prompt: "p", timeoutMs: 1, roomId: id }), { status: 429 });
  assert.equal(rooms.get(id)!.usage!.runs, 0);
  assert.equal(rooms.get(id)!.usage!.inputChars, 0);
  assert.equal(rooms.get(id)!.usage!.capped, undefined);
  await assert.rejects(run({ system: "", prompt: "boom", timeoutMs: 1, roomId: id }), { status: 429 });
  assert.equal(rooms.get(id)!.usage!.runs, 0);
});

test("usage: #227 counts gate skips per agent and mode on byAgent, without touching runs", () => {
  const { rooms, id, usage } = setup();
  rooms.update(id, (r) => { r.engine = "lean"; });
  const skip = usage.skip; // passed unbound as CoordinatorOptions.onSkip
  skip(id, "sketcher"); skip(id, "sketcher"); skip(id, "architect"); skip("gone", "sketcher");
  const u = rooms.get(id)!.usage!;
  assert.equal(u.runs, 0);
  assert.deepEqual(u.byAgent!.map((l) => [l.agent, l.engine, l.model, l.skipped, l.runs]), [["sketcher", "lean", undefined, 2, 0], ["architect", "lean", undefined, 1, 0]]);
});

test("usage: #226 each call lands on its agent, mode and model line with the API's tokens", async () => {
  const rooms = createRooms(); const id = rooms.createRoom("U").id;
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env: {} });
  const seen: string[] = [];
  const run = usage.wrap(async (i) => {
    if (i.prompt === "boom") throw new Error("timeout");
    if (i.engine === "lean") i.onUsage?.({ model: "claude-haiku-5-5", inputTokens: 10, outputTokens: 5, cacheReadTokens: 300, cacheWriteTokens: 0 });
    return "out";
  });
  const call = (extra: object, prompt = "p") => run({ system: "s", prompt, timeoutMs: 1, roomId: id, onUsage: (u) => seen.push(u.model), ...extra });
  await call({ agentId: "scribe", purpose: "agent", engine: "lean" });
  await call({ agentId: "scribe", purpose: "agent", engine: "lean" });
  await call({ agentId: "scribe", purpose: "agent", engine: "ai" });
  await call({ purpose: "build", engine: "ai" });
  await assert.rejects(call({ agentId: "sketcher", engine: "ai" }, "boom")); // no reply and nothing billed: runs only
  const u = rooms.get(id)!.usage!;
  assert.deepEqual(u.byAgent!.map((l) => [l.agent, l.engine, l.model ?? "-", l.runs, l.inputTokens, l.cacheReadTokens, l.outputChars]), [
    ["scribe", "lean", "claude-haiku-5-5", 2, 20, 600, 6], ["scribe", "ai", "-", 1, 0, 0, 3], ["build", "ai", "-", 1, 0, 0, 3]]);
  assert.equal(u.byAgent!.reduce((n, l) => n + l.runs, 0), u.runs - 1);
  assert.deepEqual(seen, ["claude-haiku-5-5", "claude-haiku-5-5"]); // the caller's own onUsage still hears it
});

test("usage: #226 addLine and callerOf", () => {
  const key = { agent: "edit", engine: "lean" as const, model: "claude-sonnet-5-5" };
  const one = addLine(undefined, key, { runs: 1, outputTokens: 7 });
  const two = addLine(one, key, { runs: 1, cacheWriteTokens: 3 });
  assert.equal(one[0].runs, 1); // not changed in place
  assert.deepEqual([two.length, two[0].runs, two[0].outputTokens, two[0].cacheWriteTokens], [1, 2, 7, 3]);
  assert.equal(addLine(two, { ...key, model: "claude-opus-5-5" }, { runs: 1 }).length, 2);
  assert.deepEqual([callerOf({ agentId: "architect", purpose: "agent" }), callerOf({ purpose: "recap" }), callerOf({})], ["architect", "recap", "other"]);
});
