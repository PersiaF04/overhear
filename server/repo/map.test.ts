import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunInput } from "../ports.ts";
import type { RepoFiles } from "./github.ts";
import { entryPointsOf, fallbackMap, languagesOf, mapPrompt, mapRepo, parseMap } from "./map.ts";

const repo: RepoFiles = {
  fullName: "acme/shop", branch: "main", truncated: false,
  tree: ["README.md", "package.json", "server/index.ts", "server/db.ts", "web/src/main.tsx", "web/package.json", "scripts/seed.py"],
  files: [
    { path: "README.md", text: "# Shop\nA tiny shop. Free to redistribute; see mongo-free docs." },
    { path: "package.json", text: '{"name":"shop","dependencies":{"pg":"8"}}' },
    { path: "web/package.json", text: '{"name":"web","dependencies":{"ioredis":"5"}}' },
  ],
};

test("languagesOf counts files per language, most used first", () => {
  assert.deepEqual(languagesOf(repo.tree), ["TypeScript", "Python"]);
});

test("fallbackMap: services from manifests, folders as modules or screens, data stores the files mention", () => {
  const m = fallbackMap(repo);
  assert.deepEqual(m.nodes.map((n) => `${n.kind}:${n.label}`),
    ["service:shop", "service:web", "module:server", "module:scripts", "datastore:Postgres", "datastore:Redis"]);
  assert.deepEqual(m.edges, [{ from: "svc:.", to: "db:Postgres" }, { from: "svc:web", to: "db:Redis" }]);
  assert.deepEqual(m.entryPoints, ["server/index.ts", "web/src/main.tsx"]);
  assert.deepEqual(entryPointsOf(["src/main.jsx", "src/deep/a/b/index.js"]), ["src/main.jsx"]);
});

test("fallbackMap: drivers in any manifest style; stores alone get no edges", () => {
  const only = (path: string, text: string) => fallbackMap({ ...repo, tree: [path], files: [{ path, text }] });
  assert.ok(only("Gemfile", "gem 'pg'").nodes.some((n) => n.label === "Postgres"));
  assert.ok(only("composer.json", '{"predis/predis":"2"}').nodes.some((n) => n.label === "Redis"));
  assert.ok(only("requirements.txt", "aiosqlite==0.20").nodes.some((n) => n.label === "SQLite"));
  const compose = only("compose.yaml", "services:\n  db:\n    image: postgres\n  cache:\n    image: redis");
  assert.deepEqual(compose.nodes.filter((n) => n.kind === "datastore").map((n) => n.label), ["Postgres", "Redis"]);
  assert.deepEqual(compose.edges, []);
});

test("parseMap keeps valid nodes and edges, drops unknown kinds and dangling edges; null when unusable", () => {
  const raw = "```json\n" + JSON.stringify({ summary: "A shop.", nodes: [
    { id: "api", kind: "service", label: "API", path: "server" }, { id: "db", kind: "datastore", label: "Postgres" },
    { id: "x", kind: "planet", label: "?" }, { id: "api", kind: "module", label: "dup" },
  ], edges: [{ from: "api", to: "db", label: "SQL" }, { from: "api", to: "x" }] }) + "\n```";
  const p = parseMap(raw, repo)!;
  assert.equal(p.summary, "A shop.");
  assert.deepEqual(p.map.nodes.map((n) => n.id), ["api", "db"]);
  assert.deepEqual(p.map.edges, [{ from: "api", to: "db", label: "SQL" }]);
  assert.deepEqual(p.map.languages, ["TypeScript", "Python"]);
  assert.equal(parseMap("sorry, I can't", repo), null);
  assert.equal(parseMap('{"summary":"s","nodes":[]}', repo), null);
});

test("mapRepo asks the model for this room and uses its map", async () => {
  const seen: RunInput[] = [];
  const out = await mapRepo(repo, async (i) => { seen.push(i); return '{"summary":"A shop.","nodes":[{"id":"a","kind":"service","label":"App"}],"edges":[]}'; }, "R1");
  assert.equal(out.summary, "A shop.");
  assert.equal((seen[0] as RunInput & { roomId?: string }).roomId, "R1");
  assert.match(seen[0].prompt, /--- README\.md ---\n# Shop/);
});

test("mapRepo falls back to the plain map when the model fails or replies nonsense", async () => {
  for (const run of [async () => { throw new Error("timeout"); }, async () => "no json here"]) {
    const out = await mapRepo(repo, run, "R1");
    assert.match(out.summary, /acme\/shop: 7 files in TypeScript, Python/);
    assert.ok(out.map.nodes.some((n) => n.kind === "datastore"));
  }
});

test("mapPrompt stays within its budget", () => {
  const big: RepoFiles = { ...repo, files: Array.from({ length: 60 }, (_, i) => ({ path: `f${i}.ts`, text: "x".repeat(5000) })) };
  assert.ok(mapPrompt(big, 20_000).length <= 20_000);
});
