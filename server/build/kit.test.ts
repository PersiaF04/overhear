import { test } from "node:test";
import assert from "node:assert/strict";
import { injectKit, kitScript, ONESHOT_RULES } from "./kit.ts";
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
