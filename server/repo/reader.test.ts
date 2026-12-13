import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms } from "../room.ts";
import { createRoutes } from "../routes.ts";
import { RepoError, type RepoFiles } from "./github.ts";
import { createRepoReader } from "./reader.ts";

const files: RepoFiles = { fullName: "acme/shop", branch: "main", truncated: false, tree: ["package.json", "server/index.ts"],
  files: [{ path: "package.json", text: "SECRET_FILE_CONTENT pg" }] };
const MAP = '{"summary":"A shop.","nodes":[{"id":"api","kind":"service","label":"API"}],"edges":[]}';

test("reader: reading -> ready with summary and map; the token goes to the read, never into RoomState", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("t");
  const tokens: (string | undefined)[] = []; const ready: string[] = [];
  const reader = createRepoReader({ rooms, run: async () => MAP, token: () => "ghp_SECRET",
    read: async (_url, o) => { tokens.push(o?.token); return files; }, onReady: (id, repo) => ready.push(`${id}:${repo.status}`) });
  const job = reader.add(r.id, " https://github.com/acme/shop ");
  assert.equal(rooms.get(r.id)!.repo!.status, "reading");
  assert.equal(rooms.get(r.id)!.repo!.fullName, "acme/shop");
  await job;
  const repo = rooms.get(r.id)!.repo!;
  assert.equal(repo.status, "ready"); assert.equal(repo.branch, "main"); assert.equal(repo.summary, "A shop.");
  assert.equal(repo.url, "https://github.com/acme/shop");
  assert.deepEqual(repo.map!.nodes.map((n) => n.id), ["api"]);
  assert.deepEqual(tokens, ["ghp_SECRET"]); assert.deepEqual(ready, [`${r.id}:ready`]);
  const json = JSON.stringify(rooms.get(r.id));
  assert.ok(!json.includes("ghp_SECRET") && !json.includes("SECRET_FILE_CONTENT"));
});

test("reader: plain-words failure; a bad link is a 400; a newer add or remove wins over a slow read", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("t");
  let release!: () => void; const slow = new Promise<void>((ok) => { release = ok; });
  const reader = createRepoReader({ rooms, run: async () => MAP, token: () => undefined, read: async (url) => {
    if (url.includes("private")) throw new RepoError("This repo is private: connect GitHub in Accounts first");
    if (url.includes("slow")) await slow;
    if (url.includes("boom")) throw new Error("socket hang up ghp_x");
    return files;
  } });
  await reader.add(r.id, "acme/private");
  assert.deepEqual([rooms.get(r.id)!.repo!.status, rooms.get(r.id)!.repo!.error], ["failed", "This repo is private: connect GitHub in Accounts first"]);
  await reader.add(r.id, "acme/boom");
  assert.equal(rooms.get(r.id)!.repo!.error, "Couldn't read the repo. Try again.");
  assert.throws(() => reader.add(r.id, "https://gitlab.com/a/b"), { status: 400 });
  const stale = reader.add(r.id, "acme/slow");
  reader.remove(r.id);
  release(); await stale;
  assert.equal(rooms.get(r.id)!.repo, undefined);
});

test("reader: replacing a repo aborts its model call, even one still waiting its turn", async () => {
  const rooms = createRooms(); const r = rooms.createRoom("t");
  const signals: AbortSignal[] = [];
  const reader = createRepoReader({ rooms, token: () => undefined, read: async () => files,
    run: (i) => { signals.push(i.signal!); return new Promise((_ok, no) => i.signal!.addEventListener("abort", () => no(new Error("aborted")))); } });
  const first = reader.add(r.id, "acme/shop");
  await new Promise((ok) => setImmediate(ok));
  reader.remove(r.id); await first;
  assert.equal(signals.length, 1); assert.equal(signals[0].aborted, true);
  assert.equal(rooms.get(r.id)!.repo, undefined);
});

test("route: POST /repo is host only, 202 then ready; remove: true clears it (204)", async () => {
  const rooms = createRooms();
  const repo = createRepoReader({ rooms, run: async () => MAP, token: () => undefined, read: async () => files });
  const srv = createServer(createRoutes({ rooms, repo })); await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms`;
  const post = (path: string, body: Record<string, unknown>, key = "") => fetch(base + path,
    { method: "POST", headers: { "content-type": "application/json", "x-overhear-key": key }, body: JSON.stringify(body) });
  try {
    const id = ((await (await post("", {})).json()) as { roomId: string }).roomId;
    type Who = { id: string; key: string };
    const host = await (await post(`/${id}/join`, { name: "Ana" })).json() as Who, guest = await (await post(`/${id}/join`, { name: "Ben" })).json() as Who;
    assert.equal((await post(`/${id}/repo`, { participantId: guest.id, url: "acme/shop" }, guest.key)).status, 403);
    assert.equal((await post(`/${id}/repo`, { participantId: host.id, url: "ftp://x" }, host.key)).status, 400);
    assert.equal((await post(`/${id}/repo`, { participantId: host.id, url: "https://github.com/acme/shop" }, host.key)).status, 202);
    await new Promise((ok) => setImmediate(ok));
    assert.equal(rooms.get(id)!.repo!.status, "ready");
    assert.equal((await post(`/${id}/repo`, { participantId: host.id, remove: true }, host.key)).status, 204);
    assert.equal(rooms.get(id)!.repo, undefined);
  } finally { srv.closeAllConnections(); srv.close(); }
});
