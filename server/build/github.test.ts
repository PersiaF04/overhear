import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createGithubSaver, createRepoSave, githubEnabled, type Runner } from "./github.ts";
import { createRooms } from "../room.ts";

test("github saver: writes the files, commits, runs gh repo create and returns the URL", async () => {
  const calls: Array<{ cmd: string; args: string[]; cwd?: string; files?: Record<string, string> }> = [];
  const run: Runner = async (cmd, args, cwd) => {
    const files = cmd === "gh" ? Object.fromEntries(["index.html", "BRIEF.md", "README.md"]
      .map((f) => [f, readFileSync(`${cwd}/${f}`, "utf8")])) : undefined;
    calls.push({ cmd, args, cwd, files });
    return cmd === "gh" ? "✓ Created repository me/overhear-ab12c-12121430 on GitHub\n  https://github.com/me/overhear-ab12c-12121430\n" : "";
  };
  const save = createGithubSaver(run, () => Date.UTC(2026, 11, 12, 14, 30));
  const url = await save({ roomId: "AB12C", html: "<html>app</html>", brief: "# Brief", url: "https://app.vercel.app" });
  assert.equal(url, "https://github.com/me/overhear-ab12c-12121430");
  assert.deepEqual(calls.map((c) => `${c.cmd} ${c.args[0]}`), ["git init", "git add", "git -c", "gh repo"]);
  const gh = calls[3];
  assert.deepEqual(gh.args.slice(0, 6), ["repo", "create", "overhear-ab12c-12121430", "--private", "--source", gh.cwd]);
  assert.ok(gh.args.includes("--push"));
  assert.equal(gh.files!["index.html"], "<html>app</html>");
  assert.equal(gh.files!["BRIEF.md"], "# Brief");
  assert.match(gh.files!["README.md"], /https:\/\/app\.vercel\.app/);
  assert.match(gh.files!["README.md"], /built by Overhear from a team conversation/);
  assert.equal(existsSync(gh.cwd!), false, "temp dir is deleted");
});

test("github saver: no URL in gh output is an error; enabled flag", async () => {
  await assert.rejects(createGithubSaver(async () => "")({ roomId: "A", html: "x", brief: "" }), /repo URL/);
  assert.equal(await githubEnabled({ OVERHEAR_GITHUB: "1" }, async () => { throw new Error("no"); }), true);
  assert.equal(await githubEnabled({ OVERHEAR_GITHUB: "0" }, async () => ""), false);
  assert.equal(await githubEnabled({}, async () => ""), true);
  assert.equal(await githubEnabled({}, async () => { throw new Error("not logged in"); }), false);
});

test("repo save job: sets repoSaving, then repo or repoError", async () => {
  const rooms = createRooms();
  const room = rooms.createRoom("t");
  rooms.setBuild(room.id, { status: "live", url: "https://u", brief: "b" });
  const built = new Map([[room.id, "<html></html>"]]);
  let seen: unknown;
  await createRepoSave(rooms, built, async (app) => { seen = app; assert.equal(rooms.get(room.id)!.build.repoSaving, true); return "https://github.com/me/r"; })(room.id);
  assert.deepEqual(seen, { roomId: room.id, html: "<html></html>", brief: "b", url: "https://u" });
  assert.equal(rooms.get(room.id)!.build.repo, "https://github.com/me/r");
  assert.equal(rooms.get(room.id)!.build.repoSaving, false);
  await createRepoSave(rooms, new Map(), async () => "x")(room.id);
  assert.match(rooms.get(room.id)!.build.repoError!, /build it again/);
});
