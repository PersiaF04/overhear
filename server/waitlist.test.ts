import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createWaitlist } from "./waitlist.ts";

function call(h: ReturnType<typeof createWaitlist>, method: string, body?: unknown, opts: { ip?: string; url?: string; headers?: Record<string, string> } = {}) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [typeof body === "string" ? body : JSON.stringify(body)]), {
    method, url: opts.url ?? "/api/waitlist", headers: opts.headers ?? {}, socket: { remoteAddress: opts.ip ?? "1.1.1.1" },
  });
  const out = { status: 0, body: "" };
  const res = { writeHead: (s: number) => { out.status = s; }, end: (b?: string) => { out.body = b ?? ""; } };
  return h(req as never, res as never).then(() => out);
}

function setup(adminToken?: string) {
  const dir = mkdtempSync(join(tmpdir(), "waitlist-")), file = join(dir, "waitlist.json");
  const logs: unknown[] = [], warn = console.warn, log = console.log;
  console.warn = console.log = (...a: unknown[]) => void logs.push(a);
  const h = createWaitlist({ file, adminToken });
  return { h, file, logs, done: () => { console.warn = warn; console.log = log; rmSync(dir, { recursive: true, force: true }); } };
}
const saved = (file: string) => JSON.parse(readFileSync(file, "utf8")).entries;

test("stores a sign-up once, by lowercase email, and never logs it", async () => {
  const s = setup();
  assert.equal((await call(s.h, "POST", { email: " Ada@Example.com ", note: "teams of 5" })).status, 204);
  assert.equal((await call(s.h, "POST", { email: "ada@example.com" }, { ip: "2.2.2.2" })).status, 204);
  const entries = saved(s.file);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].email, "ada@example.com");
  assert.equal(entries[0].note, "teams of 5");
  assert.ok(!JSON.stringify(s.logs).includes("ada@"));
  s.done();
});

test("refuses bad emails and long notes in plain words", async () => {
  const s = setup();
  for (const body of [{ email: "nope" }, { email: `${"a".repeat(250)}@x.io` }, {}, "{bad", { email: "a@b.co", note: "x".repeat(281) }, { email: "a@b.co", note: 5 }]) {
    const r = await call(s.h, "POST", body, { ip: Math.random().toString() });
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 40));
    assert.match(JSON.parse(r.body).error, /\w/);
  }
  s.done();
});

test("rate limits each IP to 5 an hour", async () => {
  const s = setup();
  for (let i = 0; i < 5; i++) assert.equal((await call(s.h, "POST", { email: `p${i}@x.io` })).status, 204);
  const r = await call(s.h, "POST", { email: "p6@x.io" });
  assert.equal(r.status, 429);
  assert.match(JSON.parse(r.body).error, /Try again/);
  assert.equal((await call(s.h, "POST", { email: "p6@x.io" }, { ip: "9.9.9.9" })).status, 204);
  s.done();
});

test("DELETE removes an email only with the admin token", async () => {
  const s = setup("secret");
  await call(s.h, "POST", { email: "bo@x.io" });
  assert.equal((await call(s.h, "DELETE", undefined, { url: "/api/waitlist?email=BO@x.io", headers: { "x-overhear-admin-token": "wrong" } })).status, 403);
  assert.equal(saved(s.file).length, 1);
  assert.equal((await call(s.h, "DELETE", undefined, { url: "/api/waitlist?email=BO@x.io", headers: { "x-overhear-admin-token": "secret" } })).status, 204);
  assert.equal(saved(s.file).length, 0);
  s.done();
  const off = setup();
  assert.equal((await call(off.h, "DELETE", undefined, { url: "/api/waitlist?email=a@b.co" })).status, 501);
  off.done();
});
