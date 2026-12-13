import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms, RoomError } from "../room.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRoutes } from "../routes.ts";
import { createIssueExporter } from "./issues.ts";

function setup(token: string | undefined, fail = false) {
  const rooms = createRooms();
  const r = rooms.createRoom("Launch sync");
  rooms.addNotes(r.id, [{ id: "t1", kind: "todo", text: "fix login", at: 1, by: "Ana", priority: "high" },
    { id: "t2", kind: "todo", text: "write docs", at: 1 }, { id: "d1", kind: "decision", text: "ship friday", at: 1 }]);
  const calls: { url: string; auth: string; body: { title: string; body: string } }[] = [];
  const fetcher = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
    return fail ? { ok: false, status: 404, json: async () => ({ message: "Not Found" }) }
      : { ok: true, status: 201, json: async () => ({ html_url: `https://github.com/o/r/issues/${calls.length}` }) };
  };
  const exp = createIssueExporter({ get: rooms.get, token: () => token, setNoteExport: rooms.setNoteExport, fetcher });
  return { rooms, id: r.id, calls, exp };
}

test("export: one issue per todo, remembered on the note, never twice", async () => {
  const { rooms, id, calls, exp } = setup("tok");
  const first = await exp(id, "o/r");
  assert.deepEqual(first.map((x) => [x.noteId, x.created]), [["t1", true], ["t2", true]]);
  assert.equal(calls[0].url, "https://api.github.com/repos/o/r/issues");
  assert.equal(calls[0].auth, "Bearer tok");
  assert.equal(calls[0].body.title, "fix login");
  assert.match(calls[0].body.body, /Raised by: Ana\nPriority: high/);
  assert.equal(rooms.get(id)!.notes[0].exported?.github, "https://github.com/o/r/issues/1");
  const again = await exp(id, "o/r");
  assert.equal(calls.length, 2, "no new issues");
  assert.deepEqual(again.map((x) => [x.url, x.created]), [["https://github.com/o/r/issues/1", false], ["https://github.com/o/r/issues/2", false]]);
});

test("export: only the chosen todos", async () => {
  const { id, calls, exp } = setup("tok");
  assert.deepEqual((await exp(id, "o/r", ["t2", "d1"])).map((x) => x.noteId), ["t2"]);
  assert.equal(calls.length, 1);
});

test("export: plain-words errors", async () => {
  const none = setup(undefined);
  await assert.rejects(none.exp(none.id, "o/r"), (e: RoomError) => e.status === 400 && e.message === "Connect GitHub in Accounts first");
  const bad = setup("tok");
  await assert.rejects(bad.exp(bad.id, "not a repo"), (e: RoomError) => e.status === 400);
  const refused = setup("tok", true);
  await assert.rejects(refused.exp(refused.id, "o/r"), (e: RoomError) => e.status === 502 && e.message === "GitHub said 404: Not Found");
  assert.equal(refused.rooms.get(refused.id)!.notes[0].exported, undefined);
});

test("export route: host only, returns the issues", async () => {
  const { rooms, id, exp } = setup("tok");
  const host = rooms.join(id, "Ana"), guest = rooms.join(id, "Ben");
  const routes = createRoutes({ rooms, exportIssues: exp });
  const server = createServer((req, res) => void routes(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const post = (pid: string, body: object) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/rooms/${id}/export/github-issues`,
    { method: "POST", headers: { "x-overhear-key": rooms.keyOf(pid)! }, body: JSON.stringify({ participantId: pid, ...body }) });
  try {
    assert.equal((await post(guest.id, { repo: "o/r" })).status, 403);
    assert.equal((await post(host.id, { repo: "o/r", todoIds: "t1" })).status, 400);
    const ok = await post(host.id, { repo: "o/r", todoIds: ["t1"] });
    assert.deepEqual(((await ok.json()) as { issues: { noteId: string }[] }).issues.map((x) => x.noteId), ["t1"]);
  } finally { server.closeAllConnections(); server.close(); }
});

test("export: skips a todo deleted mid-export; long todos keep their full text", async () => {
  const { rooms, id, calls } = setup("tok");
  const host = rooms.join(id, "Ana");
  rooms.editNote(id, "t2", host.id, { text: "x".repeat(300) });
  let first = true;
  const exp = createIssueExporter({ get: rooms.get, token: () => "tok", setNoteExport: rooms.setNoteExport, fetcher: async (_url, init) => {
    if (first) { first = false; rooms.editNote(id, "t2", host.id, { remove: true }); }
    calls.push({ url: "", auth: "", body: JSON.parse(init.body) });
    return { ok: true, status: 201, json: async () => ({ html_url: "https://github.com/o/r/issues/9" }) };
  } });
  assert.deepEqual((await exp(id, "o/r")).map((x) => x.noteId), ["t1"]);
  rooms.addNotes(id, [{ id: "t3", kind: "todo", text: "y".repeat(248) + "😀".repeat(5), at: 1 }]);
  await exp(id, "o/r", ["t3"]);
  const long = calls.at(-1)!.body;
  assert.equal(long.title, "y".repeat(248) + "😀…");
  assert.ok(long.body.startsWith("y".repeat(248) + "😀".repeat(5) + "\n"));
});
