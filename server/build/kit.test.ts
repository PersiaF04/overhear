import { test } from "node:test";
import assert from "node:assert/strict";
import { injectKit, kitScript, MEMORY_KIT, ONESHOT_RULES } from "./kit.ts";
import { createRooms } from "../room.ts";
import { createBuilder, BUILD_SYSTEM } from "./builder.ts";

test("injectKit puts window.db first in <head>, or at the top", () => {
  const out = injectKit("<html><head><title>x</title></head><body></body></html>", "/apps/R/");
  assert.ok(out.startsWith("<html><head><script>"), out.slice(0, 40));
  assert.match(out, /"\/apps\/R\/"\+"db\/"/);
  assert.ok(injectKit("<p>hi</p>", "/b/").startsWith("<script>"));
  assert.match(kitScript("/b/"), /window\.db=\{list/);
});

test("builder: one shot uses the kit rules and keeps the mode for changes", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("O"); const systems: string[] = [];
  const build = createBuilder({ rooms, run: async ({ system }) => { systems.push(system); return "<html>a</html>"; }, deploy: async () => "u" });
  await build(r.id, { mode: "oneshot" });
  assert.equal(rooms.get(r.id)!.build.mode, "oneshot");
  await build(r.id, { changes: ["dark"] });
  assert.equal(rooms.get(r.id)!.build.mode, "oneshot");
  await build(r.id);
  assert.equal(rooms.get(r.id)!.build.mode, "page");
  assert.deepEqual(systems, [`${BUILD_SYSTEM}\n\n${ONESHOT_RULES}`, `${BUILD_SYSTEM}\n\n${ONESHOT_RULES}`, BUILD_SYSTEM]);
});

test("MEMORY_KIT: the same db API in memory, for previews", async () => {
  const win: Record<string, any> = {};
  new Function("window", MEMORY_KIT.replace(/<\/?script>/g, ""))(win);
  const seen: number[] = [];
  win.db.watch("todos", (items: unknown[]) => seen.push(items.length));
  const a = await win.db.add("todos", { text: "x" });
  await win.db.update("todos", a.id, { done: true });
  assert.equal((await win.db.list("todos"))[0].done, true);
  await win.db.remove("todos", a.id);
  assert.deepEqual(seen, [0, 1, 1, 0]);
  assert.match(injectKit("<head></head>", "", MEMORY_KIT), /^<head><script>\(\(\)=>\{const D=/);
});

test("secrets.fetch: calls the room's secret route and returns a Response-like; previews refuse plainly", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const fakeFetch = async (url: string, init: RequestInit) => { sent.push({ url, init });
    return new Response(JSON.stringify({ status: 201, headers: { "content-type": "application/json" }, body: '{"a":1}' })); };
  const win: Record<string, any> = {};
  new Function("window", "fetch", kitScript("/apps/R/").replace(/<\/?script>/g, ""))(win, fakeFetch);
  const r = await win.secrets.fetch("OPENAI_API_KEY", "https://api.openai.com/v1/x", { method: "POST", headers: { "X-A": "1" }, body: { q: 1 } });
  assert.equal(sent[0].url, "/apps/R/secret/OPENAI_API_KEY");
  assert.deepEqual(JSON.parse(String(sent[0].init.body)), { url: "https://api.openai.com/v1/x", method: "POST", headers: { "x-a": "1" }, body: '{"q":1}' });
  assert.equal(r.ok, true); assert.equal(r.status, 201); assert.deepEqual(await r.json(), { a: 1 });
  const mem: Record<string, any> = {};
  new Function("window", MEMORY_KIT.replace(/<\/?script>/g, ""))(mem);
  await assert.rejects(mem.secrets.fetch("K", "https://x.com/"), /secrets work once the app is live/);
  assert.match(ONESHOT_RULES, /secrets\.fetch/);
});
