import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appPages, loadAppFiles, publish } from "./apps.ts";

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

test("a failed write throws and keeps the old page, so a build can't go live unsaved", () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  a.apps.set("ROOM1", "<p>v1</p>");
  rmSync(join(dir, "ROOM1"), { recursive: true });
  writeFileSync(join(dir, "ROOM1"), "a file where the folder should be");
  assert.throws(() => a.apps.set("ROOM1", "<p>v2</p>"), /couldn't save the app/);
  assert.throws(() => a.history.set("ROOM1", ["<p>v2</p>"]), /couldn't save the app/);
  assert.equal(a.apps.get("ROOM1"), "<p>v1</p>");
  assert.equal(a.history.get("ROOM1"), undefined);
});

test("one-shot pages are saved without the kit and get today's base URL when served", () => {
  const dir = fresh();
  loadAppFiles(dir).apps.set("R", "<html><head></head><body>app</body></html>");
  loadAppFiles(dir).history.set("R", ["<html><head></head><body>v1</body></html>"]);
  let base = "https://old.example/apps/R/";
  const a = loadAppFiles(dir);
  assert.ok(!a.apps.get("R")!.includes("old.example"));
  const pages = appPages(a, () => true, () => base);
  base = "https://new.example/apps/R/";
  assert.match(pages.live("R")!, /new\.example\/apps\/R\//);
  assert.doesNotMatch(pages.live("R")!, /old\.example/);
  assert.match(pages.version("R", 1)!, /new\.example.*v1/s);
  assert.equal(appPages(a, () => false, () => base).live("R"), "<html><head></head><body>app</body></html>");
  assert.equal(pages.version("R", 2), undefined);
});

test("a publish is all-or-nothing: a failure at any write leaves page, code and history at the previous version (#135)", async () => {
  for (const step of ["history", "built", "live"] as const) {
    const dir = fresh();
    const a = loadAppFiles(dir);
    const deploy = async (id: string, html: string) => { a.apps.set(id, html); return `/apps/${id}/`; };
    await publish("R", "v1", { ...a, deploy });
    // The next write to `step` fails once (a full disk between two writes of one publish).
    const map = step === "live" ? a.apps : a[step] as Map<string, unknown>;
    const set = map.set.bind(map);
    map.set = (id, v) => { map.set = set; throw new Error(`disk full (${step})`); };
    await assert.rejects(publish("R", "v2", { ...a, deploy }), new RegExp(`disk full \\(${step}\\)`));
    for (const b of [a, loadAppFiles(dir)]) {
      assert.equal(b.apps.get("R"), "v1", step);
      assert.equal(b.built.get("R"), "v1", step);
      assert.deepEqual(b.history.get("R"), ["v1"], step);
    }
  }
});

test("a first publish that fails leaves nothing behind", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  await assert.rejects(publish("R", "v1", { ...a, deploy: async () => { throw new Error("vercel down"); } }), /vercel down/);
  for (const b of [a, loadAppFiles(dir)]) assert.equal(b.apps.size + b.built.size + b.history.size, 0);
});
