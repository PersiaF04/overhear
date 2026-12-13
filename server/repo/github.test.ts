import { test } from "node:test";
import assert from "node:assert/strict";
import { keyScore, MAX_FILES, parseRepoUrl, readRepo, type RepoFetch } from "./github.ts";

type Entry = { path: string; size?: number };
/** A fake GitHub: repo meta, a tree, and raw files; records every call. Private repos answer 404 without the right token. */
function fakeGithub(tree: Entry[], opts: { private?: boolean; token?: string; text?: (p: string) => string } = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => String(body) });
  const fetch: RepoFetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (init.headers.authorization === "Bearer expired") return res(401, {});
    if (opts.private && init.headers.authorization !== `Bearer ${opts.token}`) return res(404, {});
    if (url.endsWith("/repos/acme/shop")) return res(200, { default_branch: "main" });
    if (url.includes("/git/trees/main")) return res(200, { tree: tree.map((e) => ({ path: e.path, type: "blob", size: e.size ?? 10 })) });
    const raw = /raw\.githubusercontent\.com\/acme\/shop\/main\/(.+)$/.exec(url);
    if (raw) return res(200, (opts.text ?? ((p: string) => `// ${p}`))(decodeURIComponent(raw[1])));
    return res(404, {});
  };
  return { fetch, calls };
}

test("parseRepoUrl: GitHub links and owner/name; anything else is null", () => {
  assert.deepEqual(parseRepoUrl("https://github.com/acme/shop"), { owner: "acme", name: "shop" });
  assert.deepEqual(parseRepoUrl("github.com/acme/shop.git"), { owner: "acme", name: "shop" });
  assert.deepEqual(parseRepoUrl("https://github.com/acme/my.app/tree/dev"), { owner: "acme", name: "my.app" });
  assert.deepEqual(parseRepoUrl("acme/shop"), { owner: "acme", name: "shop" });
  assert.equal(parseRepoUrl("https://gitlab.com/acme/shop"), null);
  assert.equal(parseRepoUrl("http://evil.test/acme/shop"), null);
  assert.equal(parseRepoUrl("not a repo"), null);
  assert.deepEqual(parseRepoUrl("https://GitHub.com/acme/shop"), { owner: "acme", name: "shop" });
  assert.equal(parseRepoUrl("https://evil/github.com/acme/shop"), null);
  assert.equal(parseRepoUrl("https://github.com.evil.test/acme/shop"), null);
});

test("keyScore: README and manifests first, then infra, entry points, routes; plain files score 0", () => {
  assert.ok(keyScore("README.md") > keyScore("package.json"));
  assert.ok(keyScore("package.json") > keyScore("docker-compose.yml"));
  assert.ok(keyScore("server/index.ts") > keyScore("server/routes/users.ts"));
  assert.equal(keyScore("src/utils/math.ts"), 0);
});

test("readRepo: a public repo is read anonymously; skips vendored, build, binary and big files", async () => {
  const gh = fakeGithub([{ path: "README.md" }, { path: "package.json" }, { path: "server/index.ts" }, { path: "src/utils/math.ts" },
    { path: "node_modules/x/index.js" }, { path: "dist/index.js" }, { path: "logo.png" }, { path: "big/index.ts", size: 200_000 }]);
  const r = await readRepo("https://github.com/acme/shop", { fetch: gh.fetch });
  assert.equal(r.fullName, "acme/shop"); assert.equal(r.branch, "main");
  assert.deepEqual(r.tree, ["README.md", "package.json", "server/index.ts", "src/utils/math.ts"]);
  assert.deepEqual(r.files.map((f) => f.path), ["README.md", "package.json", "server/index.ts"]);
  assert.ok(gh.calls.every((c) => !c.headers.authorization));
});

test("readRepo: private without a token says so plainly; with the room's token it sends Authorization", async () => {
  const gh = fakeGithub([{ path: "README.md" }], { private: true, token: "ghp_SECRET" });
  await assert.rejects(readRepo("acme/shop", { fetch: gh.fetch }), { message: "This repo is private: connect GitHub in Accounts first" });
  const r = await readRepo("acme/shop", { fetch: gh.fetch, token: "ghp_SECRET" });
  assert.equal(r.files.length, 1);
  assert.ok(gh.calls.slice(1).every((c) => c.headers.authorization === "Bearer ghp_SECRET"));
  await assert.rejects(readRepo("acme/shop", { fetch: gh.fetch, token: "wrong" }), (e: Error) => /Couldn't find acme\/shop/.test(e.message) && !e.message.includes("wrong"));
  await assert.rejects(readRepo("https://gitlab.com/a/b", { fetch: gh.fetch }), /doesn't look like a GitHub repo/);
  await assert.rejects(readRepo("acme/shop", { fetch: gh.fetch, token: "expired" }), /token no longer works/);
});

test("readRepo: an expired token still reads a public repo anonymously", async () => {
  const gh = fakeGithub([{ path: "README.md" }]);
  const r = await readRepo("acme/shop", { fetch: gh.fetch, token: "expired" });
  assert.equal(r.files.length, 1); assert.equal(r.truncated, false);
  assert.ok(gh.calls.slice(1).every((c) => !c.headers.authorization));
});

test("readRepo: reads at most MAX_FILES key files and drops files that turn out binary", async () => {
  const tree = Array.from({ length: 80 }, (_, i) => ({ path: `svc${i}/package.json` }));
  const gh = fakeGithub([...tree, { path: "README.md" }], { text: (p) => (p === "svc0/package.json" ? "\u0000bin" : "{}") });
  const r = await readRepo("acme/shop", { fetch: gh.fetch });
  assert.equal(r.tree.length, 81);
  assert.equal(gh.calls.filter((c) => c.url.includes("raw.githubusercontent")).length, MAX_FILES);
  assert.equal(r.files[0].path, "README.md");
  assert.ok(!r.files.some((f) => f.path === "svc0/package.json"));
});
