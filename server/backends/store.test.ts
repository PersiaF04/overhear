import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore, LIMITS, type Item } from "./store.ts";
import { json } from "../testing.ts";
import { createDataRoutes } from "./routes.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "ohdb-"));

test("store: add, list, update, remove; saved across restarts; reports changes", () => {
  const dir = tmp(); const changed: string[] = [];
  try {
    const s = createFileStore(dir, (a) => changed.push(a), () => 7);
    const it = s.add("R1", "orders", { name: "desk", id: "spoof", price: 99 });
    assert.equal(it.createdAt, 7); assert.notEqual(it.id, "spoof");
    s.update("R1", "orders", it.id, { price: 89, createdAt: 1 });
    assert.deepEqual(createFileStore(dir).list("R1", "orders"), [{ name: "desk", price: 89, id: it.id, createdAt: 7 }]);
    assert.deepEqual(s.summary("R1"), [{ collection: "orders", count: 1 }]);
    s.remove("R1", "orders", it.id);
    assert.deepEqual(s.list("R1", "orders"), []);
    assert.deepEqual(changed, ["R1", "R1", "R1"]);
    assert.throws(() => s.add("R1", "Bad Name", {}), /lowercase/);
    assert.throws(() => s.add("R1", "big", { x: "a".repeat(LIMITS.itemBytes) }), /too large/);
    assert.throws(() => s.remove("R1", "orders", "nope"), /not found/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("routes: CORS, CRUD over HTTP, unknown apps and bad bodies", async () => {
  const dir = tmp(); const s = createFileStore(dir); const handle = createDataRoutes(s, (a) => a === "R1");
  const srv = createServer(async (req, res) => { if (!(await handle(req, res))) { res.writeHead(418); res.end(); } });
  await new Promise<void>((ok) => srv.listen(0, ok));
  const u = (p: string) => `http://127.0.0.1:${(srv.address() as AddressInfo).port}${p}`;
  const j = (method: string, body?: unknown) => ({ method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    assert.equal((await fetch(u("/apps/R1/db/todos"), { method: "OPTIONS" })).headers.get("access-control-allow-origin"), "*");
    const added = await json<Item>(await fetch(u("/apps/R1/db/todos"), j("POST", { text: "buy milk" })));
    assert.equal(added.text, "buy milk");
    assert.equal((await json<Item>(await fetch(u(`/apps/R1/db/todos/${added.id}`), j("PATCH", { done: true })))).done, true);
    assert.equal((await json<{ items: Item[] }>(await fetch(u("/apps/R1/db/todos")))).items.length, 1);
    assert.equal((await fetch(u(`/apps/R1/db/todos/${added.id}`), j("DELETE"))).status, 204);
    assert.equal((await fetch(u("/apps/NOPE/db/todos"))).status, 404);
    assert.equal((await fetch(u("/apps/R1/db/todos"), { method: "POST", body: "[1]" })).status, 400);
    assert.equal((await fetch(u("/apps/R1/"))).status, 418, "not a db path: left to the caller");
  } finally { srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("store: drop deletes everything an app saved, on disk and in memory (#119)", () => {
  const dir = tmp();
  try {
    const s = createFileStore(dir);
    s.add("R1", "orders", { name: "desk" });
    s.add("R2", "orders", { name: "lamp" });
    assert.deepEqual(s.apps().map((a) => a.app).sort(), ["R1", "R2"]);
    s.drop("R1");
    assert.deepEqual(s.apps().map((a) => a.app), ["R2"]);
    assert.deepEqual(s.list("R1", "orders"), []);
    assert.deepEqual(createFileStore(dir).list("R1", "orders"), []);
    assert.equal(createFileStore(dir).list("R2", "orders").length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("routes: a room deleted while a save uploads stays deleted (#119)", async () => {
  const dir = tmp(); const s = createFileStore(dir);
  let checks = 0;
  const handle = createDataRoutes(s, () => ++checks === 1); // exists when the request starts, gone once the body is in
  const srv = createServer(async (req, res) => { await handle(req, res); });
  await new Promise<void>((ok) => srv.listen(0, ok));
  try {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/apps/R1/db/todos`, { method: "POST", body: JSON.stringify({ text: "x" }) });
    assert.equal(res.status, 404);
    assert.deepEqual(s.apps(), []);
  } finally { srv.close(); rmSync(dir, { recursive: true, force: true }); }
});
