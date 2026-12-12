import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { createBuilder } from "./builder.ts";
import { createSteer, voiceChange } from "./steer.ts";

function setup(run: (p: string) => Promise<string>) {
  const rooms = createRooms(); const r = rooms.createRoom("S");
  const hostP = rooms.join(r.id, "Persia"); const guest = rooms.join(r.id, "Kenny");
  const built = new Map<string, string>(); const jobs = new Map<string, Promise<void>>(); const history = new Map<string, string[]>();
  const deployed: string[] = []; const prompts: string[] = [];
  const deploy = async (_id: string, html: string) => { deployed.push(html); return `https://x/v${deployed.length}`; };
  const model = async ({ prompt }: { prompt: string }) => { prompts.push(prompt); return run(prompt); };
  const build = createBuilder({ rooms, run: model, deploy, built, jobs, history });
  const steer = createSteer({ rooms, run: model, deploy, build, built, jobs, history, now: () => 1 });
  return { rooms, id: r.id, host: hostP.id, guest: guest.id, build, steer, jobs, deployed, prompts };
}
const settle = (jobs: Map<string, Promise<void>>, id: string) => jobs.get(id)!;

test("steer: guest suggests, host applies, live app updates to version 2; undo makes version 3", async () => {
  const t = setup(async (p) => p.startsWith("Change requested") ? "<html>dark</html>" : "<html>v1</html>");
  await t.build(t.id);
  const c = t.steer.change(t.id, t.guest, "make it dark");
  assert.equal(c.status, "suggested");
  assert.throws(() => t.steer.decide(t.id, c.id, t.guest, "apply"), /only the host/);
  t.steer.decide(t.id, c.id, t.host, "apply");
  await settle(t.jobs, t.id);
  let b = t.rooms.get(t.id)!.build;
  assert.deepEqual(b.versions!.map((v) => [v.n, v.change]), [[1, undefined], [2, "make it dark"]]);
  assert.equal(b.changes![0].status, "applied");
  assert.equal(b.url, "https://x/v2");
  t.steer.undo(t.id, t.host);
  await settle(t.jobs, t.id);
  b = t.rooms.get(t.id)!.build;
  assert.deepEqual(t.deployed, ["<html>v1</html>", "<html>dark</html>", "<html>v1</html>"]);
  assert.equal(b.versions!.at(-1)!.change, "Back to version 1");
});

test("steer: a host change while the first version is written restarts it with the change", async () => {
  let release!: () => void;
  const gate = new Promise<void>((ok) => { release = ok; });
  const t = setup(async (p) => { if (!p.includes("make it dark")) await gate; return "<html>ok</html>"; });
  const first = t.build(t.id);
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(t.rooms.get(t.id)!.build.stage, "writing");
  t.steer.change(t.id, t.host, "make it dark");
  await settle(t.jobs, t.id);
  release(); await first;
  const b = t.rooms.get(t.id)!.build;
  assert.equal(b.status, "live");
  assert.match(t.prompts.at(-1)!, /- make it dark/);
  assert.equal(b.changes![0].status, "applied");
  assert.deepEqual(b.versions!.map((v) => v.change), ["make it dark"], "the replaced run must not overwrite the new one");
});

test("steer: rejects, empty text, idle builds and early undo", async () => {
  const t = setup(async () => "<html>a</html>");
  assert.throws(() => t.steer.change(t.id, t.host, "x"), /build the app first/);
  await t.build(t.id);
  assert.throws(() => t.steer.change(t.id, t.host, "  "), /say what/);
  assert.throws(() => t.steer.undo(t.id, t.host), /nothing to undo/);
  const c = t.steer.change(t.id, t.guest, "bigger");
  t.steer.decide(t.id, c.id, t.host, "reject");
  assert.equal(t.rooms.get(t.id)!.build.changes![0].status, "rejected");
});

test("voiceChange picks out spoken change requests only", () => {
  assert.equal(voiceChange("Helper, make it dark"), "make it dark");
  assert.equal(voiceChange("hey helper add a price filter"), "add a price filter");
  assert.equal(voiceChange("make it dark"), undefined);
  assert.equal(voiceChange("Helper, research desks"), undefined);
});
