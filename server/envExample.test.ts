// #235: .env.example lists every variable the server reads, so a new one can't go undocumented.
// Adding a variable? Add a commented `# NAME=default` line (with a one-line description) to .env.example.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clientsFromEnv } from "./auth/oauth.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
/** Env reads that aren't settings: node:test sets NODE_TEST_CONTEXT in its test processes. */
const NOT_CONFIG = new Set(["NODE_TEST_CONTEXT"]);

/** Names read as env.X, env?.X, env["X"] (process.env too) or destructured as `{ X: x } = env`. */
function envReads(src: string): string[] {
  const names = [...src.matchAll(/\benv\??\.([A-Z][A-Z0-9_]*)\b|\benv\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g)].map((m) => m[1] ?? m[2]);
  for (const [, body] of src.matchAll(/\{([^{}]*)\}\s*=\s*(?:process\.)?env\b/g)) names.push(...body.match(/\b[A-Z][A-Z0-9_]*(?=\s*[:,]|\s*$)/g) ?? []);
  return names;
}

/** Names the OAuth code builds from a template (OVERHEAR_${PROVIDER}_CLIENT_ID), seen by reading through a Proxy. */
function templatedReads(): string[] {
  const seen: string[] = [];
  clientsFromEnv(new Proxy({}, { get: (_, k) => { seen.push(String(k)); return undefined; } }));
  return seen;
}

function serverReads(): Set<string> {
  const files = readdirSync(join(root, "server"), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const names = files.flatMap((f) => envReads(readFileSync(join(root, "server", f), "utf8")));
  return new Set([...names, ...templatedReads()].filter((n) => !NOT_CONFIG.has(n)));
}

/** NAME from `NAME=...` and commented `# NAME=...` lines. */
function exampleNames(text: string): Set<string> {
  return new Set([...text.matchAll(/^#?\s*([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((m) => m[1]));
}

test("envReads finds dot, bracket, optional and destructured reads", () => {
  const src = `process.env.PORT; env?.A_B; env["C"]; const { D_E: d, F } = env; other.G; Env.H`;
  assert.deepEqual(envReads(src).sort(), ["A_B", "C", "D_E", "F", "PORT"]);
});

test("the OAuth template names are read", () => {
  assert.deepEqual(templatedReads().sort(), ["OVERHEAR_GITHUB_CLIENT_ID", "OVERHEAR_GITHUB_CLIENT_SECRET",
    "OVERHEAR_GOOGLE_CLIENT_ID", "OVERHEAR_GOOGLE_CLIENT_SECRET"]);
});

test(".env.example documents every variable the server reads, and nothing it doesn't", () => {
  const reads = serverReads(), example = exampleNames(readFileSync(join(root, ".env.example"), "utf8"));
  assert.deepEqual([...reads].filter((n) => !example.has(n)), [], "missing from .env.example");
  assert.deepEqual([...example].filter((n) => !reads.has(n)), [], "in .env.example but never read in server/");
});

test(".env.example sets nothing, so a copied file changes no default", () => {
  const set = readFileSync(join(root, ".env.example"), "utf8").split(/\r?\n/).filter((l) => /^\s*[A-Za-z_]\w*=/.test(l));
  assert.deepEqual(set, []);
});
