import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { clientAddress, clientErrorsRoute, createErrorLog, errorsRoute, scrub } from "./errors.ts";

const SAID = "we should build a lunch voting board";
const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

test("scrub hides model output, quoted text and credentials, keeps one short line", () => {
  assert.equal(scrub(`claude exited 1: ${SAID}`), "claude exited 1: [details hidden]");
  assert.equal(scrub(`claude error: ${SAID}`), "claude error: [details hidden]");
  assert.equal(scrub(`Unexpected token in "${SAID}"`), 'Unexpected token in "…"');
  for (const s of [KEY, `Bearer ${KEY}`, "token=abc123", "ghp_abcdefghijklmnopqrstuvwxyz12"]) assert.doesNotMatch(scrub(`failed with ${s}`), /abc|sk-ant|ghp_/);
  assert.equal(scrub("first\nsecond"), "first");
  assert.equal(scrub(`claude exited 1: \r${SAID}`), "claude exited 1: [details hidden]");
  assert.equal(scrub(`oops\r${SAID}`), "oops");
  assert.equal(scrub("x".repeat(500), 10).length, 10);
});

test("captures builds and agent errors into the ring buffer and log lines, never transcript or keys", async () => {
  const lines: string[] = [];
  const log = createErrorLog({ size: 2, log: (l) => lines.push(l), now: () => new Date(0) });
  const patches: unknown[] = [];
  const rooms = log.watchBuilds({ setBuild: (_id: string, p: unknown) => void patches.push(p) });
  rooms.setBuild("ABCDE", { status: "building", error: undefined });
  rooms.setBuild("ABCDE", { status: "failed", error: `claude exited 1: ${SAID} ${KEY}` });
  assert.equal(patches.length, 2);
  const failing = log.watchAgents(async () => { throw new Error(`claude error: ${SAID}`); });
  await assert.rejects(failing({ system: "", prompt: SAID, timeoutMs: 1, purpose: "agent" }));
  log.capture("server", new TypeError(`Cannot read "${SAID}" with key=${KEY}`));
  assert.deepEqual(log.list().map((e) => e.source), ["server", "agent", "build"]); // newest first
  assert.match(log.list()[0].stack?.[0] ?? "", /^at .*errors\.test\.ts/); // crashes keep their code location
  assert.equal(lines.length, 3);
  for (const text of [...lines, JSON.stringify(log.list())]) {
    assert.doesNotMatch(text, /lunch voting|sk-ant|abcdefghij/);
  }
  assert.deepEqual(JSON.parse(lines[0]), { level: "error", at: "1970-01-01T00:00:00.000Z", source: "build", message: "claude exited 1: [details hidden]" });
});

test("GET /api/health/errors needs the admin token header; off without OVERHEAR_ADMIN_TOKEN", async () => {
  const log = createErrorLog({ log: () => {} });
  log.capture("server", new Error("boom"));
  let token: string | undefined = "s3cret";
  const server = createServer(errorsRoute(log, () => token));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health/errors`;
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { "x-admin-token": "wrong!" } })).status, 401);
    const ok = await fetch(url, { headers: { "x-admin-token": "s3cret" } });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { errors: { message: string }[] }).errors[0].message, "Error: boom");
    token = undefined;
    assert.equal((await fetch(url, { headers: { "x-admin-token": "s3cret" } })).status, 404);
  } finally { server.closeAllConnections(); server.close(); }
});

test("POST /api/client-errors records a scrubbed report; caps size and rate", async () => {
  const lines: string[] = [];
  const log = createErrorLog({ log: (l) => lines.push(l) });
  const server = createServer(clientErrorsRoute(log, { maxBytes: 300, perMinute: 2, allPerMinute: 3 }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/client-errors`;
  const post = (body: string) => fetch(url, { method: "POST", body }).then((r) => r.status);
  try {
    assert.equal(await post(JSON.stringify({ kind: "error", message: `Uncaught "${SAID}" ${KEY}`, file: "/assets/index.js?t=secret", line: 3, col: 9 })), 204);
    assert.equal(log.list()[0].message, 'error: Uncaught "…" [redacted] at /assets/index.js:3:9');
    assert.equal(log.list()[0].source, "client");
    assert.equal(await post("x".repeat(400)), 413);
    assert.equal(await post("{}"), 429); // third from this address in a minute
    assert.equal((await fetch(url)).status, 405);
    assert.doesNotMatch(lines.join("\n"), /lunch voting|sk-ant|secret/);
  } finally { server.closeAllConnections(); server.close(); }
});

test("each source keeps its own last N, and back-to-back repeats are counted, not added", () => {
  const log = createErrorLog({ size: 2, log: () => {} });
  log.capture("build", "build broke");
  for (let i = 0; i < 5; i++) log.capture("server", `bad request ${i}`);
  log.capture("server", "bad request 4");
  assert.deepEqual(log.list().map((e) => [e.message, e.count]), [["bad request 4", 2], ["bad request 3", undefined], ["build broke", undefined]]);
});

test("repeats with a different crash location are kept apart", () => {
  const log = createErrorLog({ log: () => {} });
  const at = (where: string) => Object.assign(new Error("same"), { stack: `Error: same\n    at ${where} (a.js:1:1)` });
  log.capture("server", at("one")); log.capture("server", at("two")); log.capture("server", at("two"));
  assert.deepEqual(log.list().map((e) => [e.stack?.[0], e.count]), [["at two (a.js:1:1)", 2], ["at one (a.js:1:1)", undefined]]);
});

test("behind a local tunnel the forwarded address counts; direct callers can't fake it", () => {
  const req = (remoteAddress: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress }, headers }) as never;
  assert.equal(clientAddress(req("127.0.0.1", { "cf-connecting-ip": "203.0.113.5" })), "203.0.113.5");
  assert.equal(clientAddress(req("::1", { "x-forwarded-for": "198.51.100.7, 10.0.0.1" })), "198.51.100.7");
  assert.equal(clientAddress(req("203.0.113.9", { "x-forwarded-for": "1.2.3.4" })), "203.0.113.9");
});
