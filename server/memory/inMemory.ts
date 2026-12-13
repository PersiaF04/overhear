// #95: the in-memory GraphStore: the default when no Neo4j is configured, and the one tests use.
import type { GraphEdge, GraphNode, GraphStore, Match, NodeFilter, Subgraph } from "./ports.ts";

const nodeKey = (team: string, id: string) => `${team}\u0000${id}`;
const edgeKey = (e: GraphEdge) => [e.team, e.from, e.kind, e.to].join("\u0000");

/** Does the node pass the filter (id, kind or kinds, equal props)? */
export function fits(n: GraphNode, f: NodeFilter = {}): boolean {
  if (f.id !== undefined && n.id !== f.id) return false;
  if (f.kind && !(Array.isArray(f.kind) ? f.kind : [f.kind]).includes(n.kind)) return false;
  return Object.entries(f.where ?? {}).every(([k, v]) => n.props[k] === v);
}

export function createInMemoryGraph(): GraphStore {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const node = (team: string, id: string) => nodes.get(nodeKey(team, id));
  const copy = <T>(x: T): T => structuredClone(x);

  return {
    async upsertNodes(list) {
      for (const n of list) nodes.set(nodeKey(n.team, n.id), copy(n));
    },
    async upsertEdges(list) {
      for (const e of list) if (node(e.team, e.from) && node(e.team, e.to)) edges.set(edgeKey(e), copy(e));
    },
    async match(team, p, limit = 50) {
      const out: Match[] = [];
      for (const e of edges.values()) {
        if (e.team !== team || e.kind !== p.edge) continue;
        const from = node(team, e.from)!, to = node(team, e.to)!;
        if (fits(from, p.from) && fits(to, p.to)) out.push(copy({ from, edge: e, to }));
      }
      const at = (m: Match) => Number(m.from.props.at ?? 0);
      return out.sort((a, b) => at(b) - at(a)).slice(0, limit);
    },
    async neighbors(team, id, depth) {
      const seen = new Set<string>(node(team, id) ? [id] : []);
      let frontier = [...seen];
      for (let d = 0; d < depth && frontier.length; d++) {
        const next: string[] = [];
        for (const e of edges.values()) {
          if (e.team !== team) continue;
          for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) if (frontier.includes(a) && !seen.has(b)) { seen.add(b); next.push(b); }
        }
        frontier = next;
      }
      const sub: Subgraph = { nodes: [...seen].map((x) => copy(node(team, x)!)), edges: [] };
      for (const e of edges.values()) if (e.team === team && seen.has(e.from) && seen.has(e.to)) sub.edges.push(copy(e));
      return sub;
    },
    async removeRoom(team, roomId) {
      const gone = new Set<string>();
      for (const [k, n] of nodes) {
        if (n.team === team && (n.id === `room:${roomId}` || n.props.room === roomId)) { gone.add(n.id); nodes.delete(k); }
      }
      for (const [k, e] of edges) if (e.team === team && (gone.has(e.from) || gone.has(e.to))) edges.delete(k);
    },
    async close() {},
  };
}
