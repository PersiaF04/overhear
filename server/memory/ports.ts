// #95 team memory: the graph-store port (docs/team-memory.md). Callers use this typed API, never raw Cypher,
// so the in-memory store (tests, default) and Neo4j (product) are interchangeable; TuringDB can follow behind it.

export type NodeKind = "Team" | "Room" | "Person" | "Repo" | "Component" | "Decision" | "Todo" | "Idea" | "Drawing";
/**
 * DECIDED_IN: Decision/Todo/Idea/Drawing -> Room.  ABOUT: Decision/Todo/Idea -> Component or Repo it names.
 * OWNS: Team -> Room, Team -> Repo, Repo -> Component.  MENTIONS: Room -> Repo it brought in; Person -> Room they joined.
 * SUPERSEDES: a newer Decision -> the one it replaces.
 */
export type EdgeKind = "DECIDED_IN" | "ABOUT" | "OWNS" | "MENTIONS" | "SUPERSEDES";
export type Scalar = string | number | boolean;
export type Props = Record<string, Scalar>;

/**
 * Node ids are unique within a team: "room:ABCDE", "note:<room>:<id>", "drawing:<room>:d1", "repo:owner/name",
 * "component:owner/name:<label, lower case>", "person:<user id>" (an Overhear user id only: never a name or an email).
 * Nodes made from one room carry props.room = its id, so deleting the room deletes them (removeRoom).
 */
export interface GraphNode { team: string; id: string; kind: NodeKind; props: Props }
export interface GraphEdge { team: string; from: string; to: string; kind: EdgeKind; props?: Props }

/** One end of a pattern: any filter left out matches everything. `where` compares props for equality. */
export interface NodeFilter { id?: string; kind?: NodeKind | NodeKind[]; where?: Props }
/** (from)-[edge]->(to), always within one team. */
export interface Pattern { from?: NodeFilter; edge: EdgeKind; to?: NodeFilter }
export interface Match { from: GraphNode; edge: GraphEdge; to: GraphNode }
export interface Subgraph { nodes: GraphNode[]; edges: GraphEdge[] }

export interface GraphStore {
  /** Creates or replaces each node's props by (team, id). */
  upsertNodes(nodes: GraphNode[]): Promise<void>;
  /** Creates or replaces each edge by (team, from, kind, to); edges whose ends don't exist are skipped. */
  upsertEdges(edges: GraphEdge[]): Promise<void>;
  /** Every match of the pattern in the team, newest `from.props.at` first, at most `limit` (default 50). */
  match(team: string, pattern: Pattern, limit?: number): Promise<Match[]>;
  /** The node and everything within `depth` hops of it (either direction), with the edges between them. */
  neighbors(team: string, id: string, depth: number): Promise<Subgraph>;
  /** #119: deletes the Room node, every node with props.room = roomId, and all their edges. */
  removeRoom(team: string, roomId: string): Promise<void>;
  close(): Promise<void>;
}
