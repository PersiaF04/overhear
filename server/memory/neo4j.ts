// #95: the Neo4j GraphStore (AuraDB in the product), used only when OVERHEAR_NEO4J_URI/USER/PASSWORD are set.
// neo4j-driver is imported lazily, so tests and default runs never load it. Kinds become labels and relationship
// types only after a whitelist check; every value travels as a parameter.
import type { EdgeKind, GraphEdge, GraphNode, GraphStore, NodeFilter, NodeKind, Pattern, Props } from "./ports.ts";
import { createInMemoryGraph } from "./inMemory.ts";

export interface Query { cypher: string; params: Record<string, unknown> }
const NODE_KINDS: NodeKind[] = ["Team", "Room", "Person", "Repo", "Component", "Decision", "Todo", "Idea", "Drawing"];
const EDGE_KINDS: EdgeKind[] = ["DECIDED_IN", "ABOUT", "OWNS", "MENTIONS", "SUPERSEDES"];
const label = (k: string) => { if (!NODE_KINDS.includes(k as NodeKind)) throw new Error(`unknown node kind ${k}`); return k; };
const relType = (k: string) => { if (!EDGE_KINDS.includes(k as EdgeKind)) throw new Error(`unknown edge kind ${k}`); return k; };
const whole = (n: number, max: number) => Math.max(0, Math.min(max, Math.floor(Number(n) || 0)));
/** Reserved on every node: team, id, nodeKind (props may have their own "kind", e.g. a Component's). */
const RESERVED = new Set(["team", "id", "nodeKind"]);
const groupBy = <T>(xs: T[], key: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) m.set(key(x), [...m.get(key(x)) ?? [], x]); return m; };

/** One MERGE per kind, each a batch: (n:Memory:<Kind> {team, id}) with its props replaced. */
export function upsertNodesQueries(nodes: GraphNode[]): Query[] {
  const byKind = groupBy(nodes, (n) => label(n.kind));
  return [...byKind].map(([kind, list]) => ({
    cypher: `UNWIND $rows AS r MERGE (n:Memory {team: r.team, id: r.id}) SET n = r.props, n.team = r.team, n.id = r.id, n.nodeKind = '${kind}', n:${kind}`,
    params: { rows: list.map((n) => ({ team: n.team, id: n.id, props: n.props })) },
  }));
}

export function upsertEdgesQueries(edges: GraphEdge[]): Query[] {
  return [...groupBy(edges, (e) => relType(e.kind))].map(([kind, list]) => ({
    cypher: `UNWIND $rows AS r MATCH (a:Memory {team: r.team, id: r.from}), (b:Memory {team: r.team, id: r.to}) MERGE (a)-[e:${kind}]->(b) SET e = r.props`,
    params: { rows: list.map((e) => ({ team: e.team, from: e.from, to: e.to, props: e.props ?? {} })) },
  }));
}

function where(v: "a" | "b", f: NodeFilter | undefined, params: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (f?.id !== undefined) { params[`${v}_id`] = f.id; out.push(`${v}.id = $${v}_id`); }
  if (f?.kind) { params[`${v}_kinds`] = (Array.isArray(f.kind) ? f.kind : [f.kind]).map(label); out.push(`${v}.nodeKind IN $${v}_kinds`); }
  Object.entries(f?.where ?? {}).forEach(([k, val], i) => { params[`${v}_k${i}`] = k; params[`${v}_v${i}`] = val; out.push(`${v}[$${v}_k${i}] = $${v}_v${i}`); });
  return out;
}

export function matchQuery(team: string, p: Pattern, limit = 50): Query {
  const params: Record<string, unknown> = { team };
  const conds = [...where("a", p.from, params), ...where("b", p.to, params)];
  return { params, cypher: `MATCH (a:Memory {team: $team})-[e:${relType(p.edge)}]->(b:Memory {team: $team})` +
    `${conds.length ? ` WHERE ${conds.join(" AND ")}` : ""} RETURN a, e, b ORDER BY coalesce(a.at, 0) DESC LIMIT ${whole(limit, 500)}` };
}

/** Two reads: the node ids within `depth` hops (at most 5), then the edges between them. */
export function neighborsQueries(team: string, id: string, depth: number): [Query, (ids: string[]) => Query] {
  const d = whole(depth, 5);
  return [{ params: { team, id }, cypher: `MATCH (s:Memory {team: $team, id: $id}) ` +
      (d ? `OPTIONAL MATCH (s)-[*1..${d}]-(m:Memory {team: $team}) RETURN s, collect(DISTINCT m) AS ms` : "RETURN s, [] AS ms") },
    (ids) => ({ params: { team, ids }, cypher: "MATCH (a:Memory {team: $team})-[e]->(b:Memory {team: $team}) WHERE a.id IN $ids AND b.id IN $ids RETURN a, e, b" })];
}

export function removeRoomQuery(team: string, roomId: string): Query {
  return { params: { team, room: roomId, roomNode: `room:${roomId}` },
    cypher: "MATCH (n:Memory {team: $team}) WHERE n.id = $roomNode OR n.room = $room DETACH DELETE n" };
}

type Raw = { properties: Record<string, unknown>; type?: string };
const toNode = (n: Raw): GraphNode => {
  const p = n.properties; const props: Props = {};
  for (const [k, v] of Object.entries(p)) if (!RESERVED.has(k)) props[k] = v as Props[string];
  return { team: String(p.team), id: String(p.id), kind: p.nodeKind as NodeKind, props };
};
const toEdge = (a: GraphNode, e: Raw, b: GraphNode): GraphEdge => ({ team: a.team, from: a.id, to: b.id, kind: e.type as EdgeKind, props: e.properties as Props });

export interface Neo4jConfig { uri: string; user: string; password: string }
export function createNeo4jGraph(cfg: Neo4jConfig): GraphStore {
  let driver: Promise<import("neo4j-driver").Driver> | undefined;
  const connect = () => (driver ??= import("neo4j-driver").then(({ default: neo4j }) => neo4j.driver(cfg.uri, neo4j.auth.basic(cfg.user, cfg.password))));
  const run = async (q: Query, read = false) =>
    (await (await connect()).executeQuery(q.cypher, q.params, read ? { routing: "READ" } : {})).records as unknown as { get(k: string): unknown }[];
  const triples = (rows: { get(k: string): unknown }[]) => rows.map((r) => {
    const a = toNode(r.get("a") as Raw), b = toNode(r.get("b") as Raw);
    return { from: a, edge: toEdge(a, r.get("e") as Raw, b), to: b };
  });
  return {
    async upsertNodes(nodes) { for (const q of upsertNodesQueries(nodes)) await run(q); },
    async upsertEdges(edges) { for (const q of upsertEdgesQueries(edges)) await run(q); },
    match: async (team, p, limit) => triples(await run(matchQuery(team, p, limit), true)),
    async neighbors(team, id, depth) {
      const [first, between] = neighborsQueries(team, id, depth);
      const row = (await run(first, true))[0];
      if (!row) return { nodes: [], edges: [] };
      const nodes = [toNode(row.get("s") as Raw), ...(row.get("ms") as Raw[]).map(toNode)];
      return { nodes, edges: triples(await run(between(nodes.map((n) => n.id)), true)).map((t) => t.edge) };
    },
    async removeRoom(team, roomId) { await run(removeRoomQuery(team, roomId)); },
    async close() { if (driver) await (await driver).close(); },
  };
}

/** Neo4j when all three OVERHEAR_NEO4J_* are set; the in-memory store otherwise. */
export function graphFromEnv(env: Record<string, string | undefined>): GraphStore {
  const { OVERHEAR_NEO4J_URI: uri, OVERHEAR_NEO4J_USER: user, OVERHEAR_NEO4J_PASSWORD: password } = env;
  return uri && user && password ? createNeo4jGraph({ uri, user, password }) : createInMemoryGraph();
}
