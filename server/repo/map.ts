// #92: turns a read repo into a RepoMap (nodes and edges) and a short summary: the model first, a plain map as fallback.
import type { RepoMap } from "../../src/shared/contract.ts";
import type { RunInput, RunModel } from "../ports.ts";
import { extractJson } from "../agents/agents.ts";
import type { RepoFiles } from "./github.ts";

type Node = RepoMap["nodes"][number];
const NODE_KINDS: Node["kind"][] = ["service", "module", "datastore", "external", "screen"];
const LANG: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", py: "Python", go: "Go", rs: "Rust",
  java: "Java", kt: "Kotlin", rb: "Ruby", php: "PHP", cs: "C#", swift: "Swift", c: "C", cpp: "C++", vue: "Vue", svelte: "Svelte", dart: "Dart",
};
const STORES: [RegExp, string][] = [[/\bpostgres(ql)?\b|["']pg["']|\bpsycopg/i, "Postgres"], [/\bmysql2?\b/i, "MySQL"], [/\bmongo(db|ose)?\b/i, "MongoDB"],
  [/\b(io|p)?redis\b/i, "Redis"], [/\b(aio)?sqlite3?\b/i, "SQLite"]];
export const MAP_TIMEOUT_MS = 90_000;

/** Main languages by file count, most used first (at most 5). */
export function languagesOf(tree: string[]): string[] {
  const n = new Map<string, number>();
  for (const p of tree) { const l = LANG[p.split(".").pop()!.toLowerCase()]; if (l) n.set(l, (n.get(l) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l]) => l);
}

export function entryPointsOf(tree: string[]): string[] {
  return tree.filter((p) => p.split("/").length <= 3 && /(^|\/)(main|index|app|server|cli|__main__|manage)\.(ts|tsx|js|jsx|mjs|py|go|rs|java|rb|kt|cs)$/.test(p)).slice(0, 8);
}

/** A plain map from manifests, top-level folders and the data stores the key files mention. */
export function fallbackMap(repo: RepoFiles): RepoMap {
  const nodes: Node[] = []; const edges: RepoMap["edges"] = [];
  const add = (n: Node) => { if (!nodes.some((x) => x.id === n.id)) nodes.push(n); };
  const manifests = repo.files.filter((f) => /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|go\.mod)$/i.test(f.path));
  for (const f of manifests) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
    add({ id: `svc:${dir || "."}`, kind: "service", label: dir || repo.fullName.split("/")[1], path: dir || undefined });
  }
  const top = [...new Set(repo.tree.filter((p) => p.includes("/")).map((p) => p.split("/")[0]))].filter((d) => !d.startsWith("."));
  for (const d of top.slice(0, 12)) if (!nodes.some((n) => n.path === d)) add({ id: `mod:${d}`, kind: /^(pages|screens|app|web|ui|frontend|client)$/i.test(d) ? "screen" : "module", label: d, path: d });
  // Only manifests and config name dependencies; prose (README, licences) would invent stores.
  const deps = repo.files.filter((f) => !/(^|\/)readme(\.\w+)?$/i.test(f.path));
  /** The service whose folder holds the file (deepest match), else the first service. */
  const owner = (path: string) => nodes.filter((n) => n.kind === "service" && (!n.path || path.startsWith(`${n.path}/`)))
    .sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))[0]?.id ?? nodes.find((n) => n.kind !== "datastore")?.id;
  for (const [re, label] of STORES) for (const f of deps) if (re.test(f.text)) {
    add({ id: `db:${label}`, kind: "datastore", label });
    const from = owner(f.path);
    if (from && !edges.some((e) => e.from === from && e.to === `db:${label}`)) edges.push({ from, to: `db:${label}` });
  }
  if (!nodes.length) add({ id: "svc:.", kind: "service", label: repo.fullName.split("/")[1] });
  return { nodes, edges, languages: languagesOf(repo.tree), entryPoints: entryPointsOf(repo.tree) };
}

export const MAP_SYSTEM = "You map an existing code repository's architecture for a team who will extend it. From the file tree and key files, " +
  "name its parts as nodes: service (a deployable app, server or worker), module (a major internal part), datastore (database, cache, queue, " +
  "storage), external (a third-party API or service it calls), screen (a main UI page). Edges say who calls or uses whom, labelled in a few words. " +
  "At most 20 nodes and 30 edges; ids short and unique; path = the folder or file when there is one. summary = 2-3 plain sentences on what it " +
  "is and how it is built. Reply with one JSON object only: no prose, no code fences. Shape: " +
  '{"summary":"...","nodes":[{"id":"api","kind":"service","label":"API server","path":"server"}],"edges":[{"from":"api","to":"db","label":"reads and writes"}]}';

export function mapPrompt(repo: RepoFiles, budget = 100_000): string {
  const out = [`Repository: ${repo.fullName} (branch ${repo.branch})`,
    `File tree (${repo.tree.length} files${repo.truncated ? "; GitHub listed only part of this large repo" : ""}):`, ...repo.tree.slice(0, 400)];
  let left = budget - out.join("\n").length;
  for (const f of repo.files) {
    const part = `\n--- ${f.path} ---\n${f.text.slice(0, 3000)}`;
    if (part.length > left) break;
    out.push(part); left -= part.length;
  }
  return out.join("\n");
}

/** The model's map, validated (unknown kinds, dangling edges and extras dropped); null when unusable. */
export function parseMap(raw: string, repo: RepoFiles): { summary: string; map: RepoMap } | null {
  const o = extractJson(raw) as { summary?: unknown; nodes?: unknown; edges?: unknown } | undefined;
  if (!o || typeof o.summary !== "string" || !o.summary.trim() || !Array.isArray(o.nodes)) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const nodes: Node[] = [];
  for (const n of o.nodes as Record<string, unknown>[]) {
    const id = s(n?.id, 40), label = s(n?.label, 60);
    if (!id || !label || !NODE_KINDS.includes(n.kind as Node["kind"]) || nodes.some((x) => x.id === id)) continue;
    nodes.push({ id, kind: n.kind as Node["kind"], label, path: s(n.path, 200) });
    if (nodes.length === 20) break;
  }
  if (!nodes.length) return null;
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(o.edges) ? o.edges as Record<string, unknown>[] : [])
    .filter((e) => ids.has(e?.from as string) && ids.has(e?.to as string) && e.from !== e.to)
    .map((e) => ({ from: e.from as string, to: e.to as string, label: s(e.label, 40) })).slice(0, 30);
  return { summary: o.summary.trim().slice(0, 600), map: { nodes, edges, languages: languagesOf(repo.tree), entryPoints: entryPointsOf(repo.tree) } };
}

/** Asks the model (on the room's own account when it has one); falls back to the plain map on any failure. */
export async function mapRepo(repo: RepoFiles, run: RunModel, roomId: string): Promise<{ summary: string; map: RepoMap }> {
  const input: RunInput & { roomId: string } = { system: MAP_SYSTEM, prompt: mapPrompt(repo), timeoutMs: MAP_TIMEOUT_MS, roomId, purpose: "repo" };
  const parsed = await run(input).then((raw) => parseMap(raw, repo), () => null);
  if (parsed) return parsed;
  const map = fallbackMap(repo), langs = map.languages.length ? ` in ${map.languages.join(", ")}` : "";
  return { summary: `${repo.fullName}: ${repo.tree.length} files${langs}. Mapped from its manifests and folders.`, map };
}
