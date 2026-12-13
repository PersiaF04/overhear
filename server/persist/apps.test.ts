import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // One file per distinct page (v2 is also the code) plus the index.
  assert.equal(readdirSync(join(dir, "ROOM1")).length, 4);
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

const check = (a: ReturnType<typeof loadAppFiles>, live: string, pages: string[], what: string) => {
  assert.equal(a.apps.get("R"), live, what);
  assert.equal(a.built.get("R"), pages.at(-1), what);
  assert.deepEqual(a.history.get("R"), pages, what);
};

test("a publish is all-or-nothing: a failure at any step leaves page, code and history at the previous version (#135)", async () => {
  for (const step of ["live", "history", "built", "disk"] as const) {
    const dir = fresh();
    const a = loadAppFiles(dir);
    const deploy = async (id: string, html: string) => { a.apps.set(id, html); return `/apps/${id}/`; };
    await publish("R", "v1", { ...a, deploy });
    if (step === "disk") { rmSync(join(dir, "R"), { recursive: true }); writeFileSync(join(dir, "R"), "a file where the folder should be"); }
    else {
      const map = (step === "live" ? a.apps : a[step]) as Map<string, unknown>;
      map.set = () => { throw new Error(`disk full (${step})`); };
    }
    await assert.rejects(publish("R", "v2", { ...a, deploy }), /disk full|couldn't save/);
    check(a, "v1", ["v1"], step);
    if (step !== "disk") check(loadAppFiles(dir), "v1", ["v1"], step);
  }
});

test("a failed fresh rebuild never overwrites the saved version 1", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  const deploy = async (id: string, html: string) => { a.apps.set(id, html); return ""; };
  await publish("R", "old1", { ...a, deploy });
  await publish("R", "old2", { ...a, deploy });
  await assert.rejects(publish("R", "new1", { ...a, keep: false, deploy: async () => { throw new Error("no"); } }));
  check(loadAppFiles(dir), "old2", ["old1", "old2"], "reload");
});

test("nothing is saved until the page is online, so a restart mid-deploy keeps the previous version", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  await publish("R", "v1", { ...a, deploy: async (id, html) => { a.apps.set(id, html); return ""; } });
  let finish = () => {};
  const pending = publish("R", "v2", { ...a, deploy: (id, html) => new Promise((ok) => { finish = () => { a.apps.set(id, html); ok(""); }; }) });
  check(loadAppFiles(dir), "v1", ["v1"], "mid-deploy restart");
  finish(); await pending;
  check(loadAppFiles(dir), "v2", ["v1", "v2"], "after");
});

test("a first publish that fails leaves nothing behind", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  await assert.rejects(publish("R", "v1", { ...a, deploy: async () => { throw new Error("vercel down"); } }), /vercel down/);
  for (const b of [a, loadAppFiles(dir)]) assert.equal(b.apps.size + b.built.size + b.history.size, 0);
});

test("apps saved in the first layout (live.html, v<n>.html, { versions }) still load", () => {
  const dir = fresh();
  mkdirSync(join(dir, "R"), { recursive: true });
  for (const [f, t] of [["live.html", "v2"], ["built.html", "v2"], ["v1.html", "v1"], ["v2.html", "v2"], ["index.json", '{"versions":2}']]) writeFileSync(join(dir, "R", f), t);
  check(loadAppFiles(dir), "v2", ["v1", "v2"], "legacy");
});

test("one unreadable page doesn't hide the room's other pages", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  await publish("R", "code", { ...a, deploy: async (id) => { a.apps.set(id, "live page"); return ""; } });
  const { built: name } = JSON.parse(readFileSync(join(dir, "R", "index.json"), "utf8")) as { built: string };
  rmSync(join(dir, "R", name));
  const lines: string[] = [];
  const b = loadAppFiles(dir, (l) => lines.push(l));
  assert.equal(b.apps.get("R"), "live page");
  assert.equal(b.built.get("R"), undefined);
  assert.equal(lines.length, 2); // the code and version 1 (the same file)
});

test("a deleted room's saved app is gone after a restart; other rooms keep theirs (#119)", () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  a.apps.set("ROOM1", "<p>one</p>");
  a.apps.set("ROOM2", "<p>two</p>");
  a.remove!("ROOM1");
  a.remove!("../"); // never leaves the folder
  assert.equal(a.apps.get("ROOM1"), undefined);
  assert.deepEqual(readdirSync(dir), ["ROOM2"]);
  const b = loadAppFiles(dir);
  assert.equal(b.apps.get("ROOM1"), undefined);
  assert.equal(b.apps.get("ROOM2"), "<p>two</p>");
});

test("a room deleted while its publish waits on the deploy: nothing is saved or kept afterwards (#119)", async () => {
  const dir = fresh();
  const a = loadAppFiles(dir);
  a.apps.set("ROOM1", "<p>v1</p>");
  let finish!: (url: string) => void;
  const deploying = new Promise<string>((r) => { finish = r; });
  const p = publish("ROOM1", "<p>v2</p>", { built: a.built, history: a.history, atomic: a.atomic, deploy: async () => deploying });
  a.remove!("ROOM1");
  finish("https://v2");
  await assert.rejects(p, /deleted/);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(a.built.get("ROOM1"), undefined);
  assert.equal(a.history.get("ROOM1"), undefined);
});
