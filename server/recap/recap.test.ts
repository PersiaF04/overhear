import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms } from "../room.ts";
import { createRoutes } from "../routes.ts";
import { createRecapper, esc, templateSummary, toMarkdown, withOrigin } from "./recap.ts";
import { createUsage } from "../usage.ts";
import type { Recap } from "../../src/shared/contract.ts";

/** A room in full mode ("ai"): with no engine set it would follow OVERHEAR_ENGINE in the shell. */
function fullRoom(rooms: ReturnType<typeof createRooms>, title: string) {
  const r = rooms.createRoom(title);
  rooms.update(r.id, (x) => { x.engine = "ai"; });
  return r;
}

function room() {
  const rooms = createRooms();
  const r = fullRoom(rooms, "Launch sync");
  const ana = rooms.join(r.id, "Ana");
  rooms.join(r.id, "Ben");
  rooms.addUtterance(r.id, "Ana", "let's ship friday", ana.id);
  const n = (id: string, kind: "decision" | "todo" | "question" | "idea", text: string, priority?: "high" | "low") =>
    ({ id, kind, text, at: 1, by: "Ana", ...(priority ? { priority } : {}) });
  rooms.addNotes(r.id, [n("n1", "todo", "write docs", "low"), n("n2", "decision", "ship friday"),
    n("n3", "todo", "fix login", "high"), n("n4", "question", "who demos?"), n("n5", "idea", "dark mode")]);
  rooms.setBuild(r.id, { status: "live", url: "https://app.test", versions: [{ n: 1, url: "https://app.test/v1", at: 1 }] });
  return { rooms, id: r.id, ana };
}

test("recap: sections from the room, todos by priority, markdown, summary cached per version", async () => {
  const { rooms, id } = room();
  let calls = 0;
  const recap = createRecapper((x) => rooms.get(x), async (input) => { calls++; assert.equal(input.roomId, id); return " They chose Friday. "; });
  const r = (await recap(id))!;
  assert.deepEqual(r.people, ["Ana", "Ben"]);
  assert.deepEqual(r.todos.map((t) => t.text), ["fix login", "write docs"]);
  assert.deepEqual([r.decisions[0].text, r.questions[0].text, r.ideas[0].text], ["ship friday", "who demos?", "dark mode"]);
  assert.equal(r.app?.url, "https://app.test");
  assert.equal(r.summary, "They chose Friday.");
  const md = toMarkdown(r);
  for (const s of ["# Launch sync", "They chose Friday.", "## Decisions", "- **high** fix login (Ana)", "## Open questions", "- Live: https://app.test"]) assert.ok(md.includes(s), s);
  await recap(id);
  assert.equal(calls, 1, "same version: cached");
  rooms.setBuild(id, { step: "x" });
  await recap(id);
  assert.equal(calls, 2, "new version: asks again");
});

test("recap: no summary when the model fails or is off", async () => {
  const { rooms, id } = room();
  assert.equal((await createRecapper((x) => rooms.get(x), async () => { throw new Error("down"); })(id))!.summary, undefined);
  assert.equal((await createRecapper((x) => rooms.get(x))(id))!.summary, undefined);
});

test("recap route: members only, json and markdown", async () => {
  const { rooms, id, ana } = room();
  const routes = createRoutes({ rooms, recap: createRecapper((x) => rooms.get(x)) });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/rooms/${id}/recap`;
  try {
    const key = { "x-overhear-key": rooms.keyOf(ana.id)! };
    assert.equal((await fetch(`${base}?participantId=${ana.id}`)).status, 403, "no key");
    assert.equal((await fetch(`${base}?participantId=nobody`, { headers: key })).status, 403, "not in the room");
    const j = await fetch(`${base}?participantId=${ana.id}`, { headers: key });
    assert.equal(((await j.json()) as Recap).title, "Launch sync");
    const md = await fetch(`${base}?participantId=${ana.id}&format=md`, { headers: key });
    assert.match(md.headers.get("content-type") ?? "", /text\/markdown/);
    assert.ok((await md.text()).startsWith("# Launch sync"));
  } finally { server.closeAllConnections(); server.close(); }
});

test("recap: literal text in Markdown, full app links, one summary at a time per room", async () => {
  assert.equal(esc("Support List<T> & *bold*"), "Support List&lt;T&gt; &amp; \\*bold\\*");
  assert.deepEqual(["1. first", "- dash", "~~gone~~"].map(esc), ["1\\. first", "\\- dash", "\\~\\~gone\\~\\~"]);
  assert.equal(esc("see https://x.test/~a_b. *now*"), "see <https://x.test/~a_b>. \\*now\\*");
  assert.equal(esc("(wiki https://w.test/A_(b)) end"), "(wiki <https://w.test/A_(b)>) end");
  const { rooms, id } = room();
  rooms.setBuild(id, { url: "/apps/x/", versions: [{ n: 1, url: "/apps/x/v/1/", at: 1 }] });
  let release!: (s: string) => void, calls = 0;
  const recap = createRecapper((x) => rooms.get(x), () => { calls++; return new Promise((r) => { release = r; }); });
  const first = recap(id);
  rooms.setBuild(id, { step: "a" });
  const second = recap(id);
  assert.equal(calls, 1, "a newer version waits for the running summary");
  release("Done.");
  const r = withOrigin((await second)!, "https://o.test/");
  assert.equal((await first)!.summary, "Done.");
  assert.deepEqual([r.app?.url, r.app?.versions[0].url], ["https://o.test/apps/x/", "https://o.test/apps/x/v/1/"]);
});

test("recap: a summary the daily cap refused is asked again later, same room version (#118)", async () => {
  const rooms = createRooms(); const id = fullRoom(rooms, "R").id;
  let refuse = true, calls = 0;
  const recap = createRecapper((x) => rooms.get(x), async () => { calls++; if (refuse) throw Object.assign(new Error("cap"), { unrun: true }); return "Later."; });
  assert.equal((await recap(id))!.summary, undefined);
  refuse = false; // the UTC day turned over
  assert.equal((await recap(id))!.summary, "Later.");
  assert.equal((await recap(id))!.summary, "Later.");
  assert.equal(calls, 2);
});

test("recap: a model failure stays cached: asking again with no new content doesn't charge another run", async () => {
  const rooms = createRooms(); const id = fullRoom(rooms, "R").id;
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env: {} });
  const recap = createRecapper((x) => rooms.get(x), usage.wrap(async () => { throw new Error("no key"); }));
  assert.equal((await recap(id))!.summary, undefined);
  assert.equal((await recap(id))!.summary, undefined);
  assert.equal(rooms.get(id)!.usage!.runs, 1);
});

test("recap: a lean room gets a template summary from its top notes, with no model call", async () => {
  const { rooms, id } = room();
  let calls = 0;
  const recap = createRecapper((x) => ({ ...rooms.get(x)!, engine: "lean" }), async () => { calls++; return "model"; });
  const r = (await recap(id))!;
  assert.equal(r.summary, "Decided: ship friday. Next: fix login; write docs. Still open: who demos?");
  assert.equal(calls, 0);
  assert.ok(toMarkdown(r).includes("Decided: ship friday."));
  const bare = rooms.createRoom("Empty");
  assert.equal((await createRecapper((x) => ({ ...rooms.get(x)!, engine: "lean" }))(bare.id))!.summary, undefined);
});

test("recap: the template takes the first three of each, trimmed of end punctuation, and skips empty kinds", () => {
  const n = (text: string) => ({ id: text, kind: "decision" as const, text, at: 1 });
  const r = { decisions: ["a.", "b;", "c", "d"].map(n), todos: [], questions: [] } as unknown as Recap;
  assert.equal(templateSummary(r), "Decided: a; b; c.");
});

test("#231: the summary is literal in Markdown, like the notes it may quote", () => {
  const r = { roomId: "R", title: "T", date: "2026-12-16", people: [], decisions: [], todos: [], questions: [], ideas: [], flags: [], drawings: [], version: 1,
    summary: "Decided: support List<T> and *bold* claims." };
  assert.match(toMarkdown(r), /Decided: support List&lt;T&gt; and \\\*bold\\\* claims\./);
});
