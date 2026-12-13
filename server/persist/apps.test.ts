import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAppFiles } from "./apps.ts";

const root = mkdtempSync(join(tmpdir(), "overhear-apps-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `t${++n}`);

test("the live app, its code and every version come back after a restart", () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  a.built.set("ROOM1", "<p>v2</p>");
  a.apps.set("ROOM1", "<p>v2 + kit</p>");
  a.history.set("ROOM1", ["<p>v1</p>"]);
  a.history.set("ROOM1", ["<p>v1</p>", "<p>v2</p>"]);
  const b = loadAppFiles(dir);
  assert.equal(b.apps.get("ROOM1"), "<p>v2 + kit</p>");
  assert.equal(b.built.get("ROOM1"), "<p>v2</p>");
  // index.ts serves /apps/:room/v/:n/ from history[n - 1].
  assert.deepEqual(b.history.get("ROOM1"), ["<p>v1</p>", "<p>v2</p>"]);
  assert.deepEqual(readdirSync(join(dir, "ROOM1")).sort(), ["built.html", "index.json", "live.html", "v1.html", "v2.html"]);
});

test("a fresh build (history restarted) is what loads, not the old versions' count", () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  a.history.set("R", ["old1", "old2"]);
  a.history.set("R", ["new1"]);
  assert.deepEqual(loadAppFiles(dir).history.get("R"), ["new1"]);
});

test("a broken index is skipped with one log line; other apps load", () => {
  const dir = fresh();
  loadAppFiles(dir).history.set("GOOD", ["<p>ok</p>"]);
  loadAppFiles(dir).history.set("BAD", ["x"]);
  writeFileSync(join(dir, "BAD", "index.json"), "{nope");
  const lines: string[] = [];
  const b = loadAppFiles(dir, (l) => lines.push(l));
  assert.deepEqual(b.history.get("GOOD"), ["<p>ok</p>"]);
  assert.equal(b.history.get("BAD"), undefined);
  assert.equal(lines.length, 1);
});

test("an empty folder loads nothing and writes nothing until an app is built", () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  assert.equal(a.apps.size + a.built.size + a.history.size, 0);
  assert.throws(() => readdirSync(dir));
});
