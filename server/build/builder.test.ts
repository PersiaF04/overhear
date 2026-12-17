import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { createBuilder, extractHtml, describeProgress, withViewport, BUILD_TIMEOUT_MS } from "./builder.ts";

test("extractHtml strips fences and chatter; rejects non-HTML", () => {
  const vp = '<meta name="viewport" content="width=device-width, initial-scale=1">';
  assert.equal(extractHtml("Here:\n```html\n<!DOCTYPE html><html><body>hi</body></html>\n```\nDone"), `<!DOCTYPE html><html><head>${vp}</head><body>hi</body></html>`);
  assert.equal(extractHtml(`<html><head>${vp}</head>x</html> trailing`), `<html><head>${vp}</head>x</html>`);
  assert.equal(extractHtml("<html><head><title>t</title></head></html>"), `<html><head>${vp}<title>t</title></head></html>`);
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
  assert.deepEqual(states, ["building", "building", "building", "deploying", "live"]);
  assert.equal(b.stage, undefined);
  assert.deepEqual(b.versions, [{ n: 1, url: `https://x/${roomId}`, at: 42 }]);
  assert.equal(b.url, `https://x/${roomId}`);
  assert.equal(b.startedAt, 42);
  assert.equal(b.brief, input!.prompt);
  assert.equal(input!.timeoutMs, BUILD_TIMEOUT_MS);
  assert.match(input!.system, /ONLY a complete index.html/);
  assert.match(input!.system, /work on a phone/);
  assert.deepEqual(deployed, ['<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>app</body></html>']);
});

test("builder: model or deploy errors end in failed with a short error", async () => {
  const { rooms, roomId } = setup();
  await createBuilder({ rooms, run: async () => "no html", deploy: async () => "u" })(roomId);
  assert.equal(rooms.get(roomId)!.build.status, "failed");
  assert.match(rooms.get(roomId)!.build.error!, /HTML/);
  await createBuilder({ rooms, run: async () => "<html></html>", deploy: async () => { throw new Error("boom"); } })(roomId);
  assert.deepEqual([rooms.get(roomId)!.build.status, rooms.get(roomId)!.build.error], ["failed", "boom"]);
});

test("builder: streams a preview with plain-words steps through the 4 stages", async () => {
  const { rooms, roomId } = setup();
  const stages: (string | undefined)[] = [];
  rooms.subscribe(roomId, (s) => { if (stages.at(-1) !== s.build.stage) stages.push(s.build.stage); });
  const previews = new Map<string, string>();
  let t = 0;
  const steps: string[] = [];
  rooms.subscribe(roomId, (s) => { if (s.build.step && steps.at(-1) !== s.build.step) steps.push(s.build.step); });
  await createBuilder({
    rooms, previews, now: () => (t += 2000),
    run: async ({ onText }) => {
      onText?.("Sure! <!DOCTYPE html><html><body><header>Top");
      onText?.("Sure! <!DOCTYPE html><html><body><header>Top</header><button>Search</button>");
      return "<!DOCTYPE html><html><body>done</body></html>";
    },
    deploy: async () => "https://x",
  })(roomId);
  assert.deepEqual(stages, ["reading", "writing", "checking", "publishing", undefined]);
  assert.ok(steps.includes('Adding the "Search" button'), steps.join(" | "));
  assert.equal(previews.get(roomId), withViewport("<!DOCTYPE html><html><body>done</body></html>"));
  assert.ok(rooms.get(roomId)!.build.previewRev! >= 3);
});

test("describeProgress names the last part being written", () => {
  assert.equal(describeProgress("<html><body><nav>"), "Adding the menu");
  assert.equal(describeProgress("<h1>Desk finder</h1><table>"), "Adding a table");
  assert.equal(describeProgress("<div>"), "Laying out the page");
});

test("builder: versionUrl gives each version its own link", async () => {
  const { rooms, roomId } = setup();
  await createBuilder({ rooms, run: async () => "<html>a</html>", deploy: async () => "https://x/apps/R/", versionUrl: (_r, n, u) => `${u}v/${n}/` })(roomId);
  assert.equal(rooms.get(roomId)!.build.versions![0].url, "https://x/apps/R/v/1/");
});

test("builds tell the model which room they work for (#52: so it can use the room's own AI key)", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("K"); rooms.join(r.id, "Ana");
  const seen: (string | undefined)[] = [];
  const build = createBuilder({ rooms, run: async (i) => { seen.push(i.roomId); return "<html><head></head><body>ok</body></html>"; },
    deploy: async () => "https://x", built: new Map(), previews: new Map(), running: new Map(), jobs: new Map(), history: new Map() });
  await build(r.id);
  assert.deepEqual(seen, [r.id]);
});

test("#215: a recorded page is published as it is, with no model call (replay demo's build card)", async () => {
  const { rooms, roomId } = setup();
  const deployed: string[] = [];
  const build = createBuilder({ rooms, run: async () => { throw new Error("no model offline"); }, deploy: async (id, html) => { deployed.push(html); return `/apps/${id}/`; } });
  await build(roomId, { recorded: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>demo</body></html>' });
  assert.equal(rooms.get(roomId)!.build.status, "live");
  assert.match(deployed[0], /demo/);
});
