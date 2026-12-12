import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { createBuilder, extractHtml, BUILD_TIMEOUT_MS } from "./builder.ts";

test("extractHtml strips fences and chatter; rejects non-HTML", () => {
  assert.equal(extractHtml("Here:\n```html\n<!DOCTYPE html><html><body>hi</body></html>\n```\nDone"), "<!DOCTYPE html><html><body>hi</body></html>");
  assert.equal(extractHtml("<html>x</html> trailing"), "<html>x</html>");
  assert.throws(() => extractHtml("sorry, no"), /HTML/);
});

function setup() {
  const rooms = createRooms();
  const room = rooms.createRoom("T");
  const states: string[] = [];
  rooms.subscribe(room.id, (s) => states.push(s.build.status));
  return { rooms, roomId: room.id, states };
}

test("builder: building -> deploying -> live with the brief and url", async () => {
  const { rooms, roomId, states } = setup();
  let input: { system: string; prompt: string; timeoutMs: number } | undefined;
  const deployed: string[] = [];
  const build = createBuilder({
    rooms, now: () => 42,
    run: async (i) => { input = i; return "```html\n<html><body>app</body></html>\n```"; },
    deploy: async (id, html) => { deployed.push(html); return `https://x/${id}`; },
  });
  await build(roomId);
  const b = rooms.get(roomId)!.build;
  assert.deepEqual(states, ["building", "building", "deploying", "live"]);
  assert.equal(b.url, `https://x/${roomId}`);
  assert.equal(b.startedAt, 42);
  assert.equal(b.brief, input!.prompt);
  assert.equal(input!.timeoutMs, BUILD_TIMEOUT_MS);
  assert.match(input!.system, /ONLY a complete index.html/);
  assert.deepEqual(deployed, ["<html><body>app</body></html>"]);
});

test("builder: model or deploy errors end in failed with a short error", async () => {
  const { rooms, roomId } = setup();
  await createBuilder({ rooms, run: async () => "no html", deploy: async () => "u" })(roomId);
  assert.equal(rooms.get(roomId)!.build.status, "failed");
  assert.match(rooms.get(roomId)!.build.error!, /HTML/);
  await createBuilder({ rooms, run: async () => "<html></html>", deploy: async () => { throw new Error("boom"); } })(roomId);
  assert.deepEqual([rooms.get(roomId)!.build.status, rooms.get(roomId)!.build.error], ["failed", "boom"]);
});
