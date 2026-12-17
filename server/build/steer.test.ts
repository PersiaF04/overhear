import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { createBuilder, withViewport } from "./builder.ts";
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
  const t = setup(async (p) => p.startsWith("Changes requested") ? "<html>dark</html>" : "<html>v1</html>");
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
  assert.deepEqual(t.deployed, ["<html>v1</html>", "<html>dark</html>", "<html>v1</html>"].map(withViewport));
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

test("voiceChange: what an Engineer line asks for; Helper lines and plain talk are not build changes (#212)", () => {
  assert.equal(voiceChange("Engineer, make it dark"), "make it dark");
  assert.equal(voiceChange("hey engineer add a price filter"), "add a price filter");
  assert.equal(voiceChange("Hey, Engineer's turn: use bigger fonts"), "turn: use bigger fonts");
  assert.equal(voiceChange("make it dark"), undefined);
  assert.equal(voiceChange("Helper, make it dark"), undefined);
  assert.equal(voiceChange("we need an engineer, make it dark"), undefined);
});

test("steer: a change streams its preview live, and a newer change mid-edit takes over with both", async () => {
  const gates: Array<() => void> = [];
  const t = setup(async () => "<html>v1</html>");
  await t.build(t.id);
  const previews = new Map<string, string>(); let clock = 0;
  const prompts: string[] = [];
  const steer = createSteer({
    rooms: t.rooms, build: t.build, built: new Map([[t.id, "<html>v1</html>"]]), jobs: t.jobs, history: new Map([[t.id, ["<html>v1</html>"]]]),
    previews, now: () => (clock += 2000), deploy: async () => "https://x/new",
    run: async ({ prompt, onText, signal }) => {
      prompts.push(prompt);
      onText?.("<!DOCTYPE html><html><body><nav>");
      await new Promise<void>((ok, no) => { gates.push(ok); signal?.addEventListener("abort", () => no(new Error("aborted"))); });
      return "<html>dark and big</html>";
    },
  });
  steer.change(t.id, t.host, "make it dark");
  await new Promise((ok) => setTimeout(ok, 0));
  let b = t.rooms.get(t.id)!.build;
  assert.equal(b.stage, "writing");
  assert.match(b.step!, /Adding the menu · make it dark/);
  assert.equal(previews.get(t.id), "<!DOCTYPE html><html><body><nav>");
  steer.change(t.id, t.host, "bigger text");
  await new Promise((ok) => setTimeout(ok, 0));
  assert.match(prompts.at(-1)!, /- make it dark\n- bigger text/);
  gates.at(-1)!();
  await t.jobs.get(t.id);
  b = t.rooms.get(t.id)!.build;
  assert.deepEqual(b.versions!.map((v) => v.change), [undefined, "make it dark; bigger text"]);
  assert.deepEqual(b.changes!.map((c) => c.status), ["applied", "applied"]);
});

test("steer: a failed edit puts the preview back to the live page", async () => {
  const t = setup(async () => "<html>v1</html>");
  await t.build(t.id);
  const before = t.rooms.get(t.id)!.build.previewRev ?? 0;
  const previews = new Map<string, string>(); let clock = 0;
  const steer = createSteer({
    rooms: t.rooms, build: t.build, built: new Map([[t.id, "<html>v1</html>"]]), jobs: t.jobs, history: new Map([[t.id, ["<html>v1</html>"]]]),
    previews, now: () => (clock += 2000), deploy: async () => "https://x/new",
    run: async ({ onText }) => { onText?.("<!DOCTYPE html><html><script>let x ="); throw new Error("hit its length limit"); },
  });
  steer.change(t.id, t.host, "make it dark");
  await t.jobs.get(t.id)?.catch(() => {});
  const b = t.rooms.get(t.id)!.build;
  assert.equal(previews.get(t.id), "<html>v1</html>");
  assert.equal(b.status, "live");
  assert.match(b.error!, /length limit/);
  assert.equal(b.previewRev, before + 2); // one for the draft, one to reload the restored page
});

test("steer: a change to the live app is an \"edit\" call (lean runs it on Sonnet); the first build is not", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("S"); const host = rooms.join(r.id, "Persia");
  const built = new Map<string, string>(); const jobs = new Map<string, Promise<void>>(); const history = new Map<string, string[]>();
  const purposes: Array<string | undefined> = [];
  const run = async ({ purpose }: { purpose?: string }) => { purposes.push(purpose); return "<html>ok</html>"; };
  const deploy = async () => "https://x/v";
  const build = createBuilder({ rooms, run, deploy, built, jobs, history });
  const steer = createSteer({ rooms, run, deploy, build, built, jobs, history, now: () => 1 });
  await build(r.id);
  steer.change(r.id, host.id, "make it dark");
  await jobs.get(r.id);
  assert.deepEqual(purposes, ["build", "edit"]);
});
