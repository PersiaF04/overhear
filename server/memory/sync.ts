// #95: write-through from rooms into team memory, and the Architect's "decided before" block (docs/team-memory.md).
// Only note text, drawing titles and the repo map go in: never transcript lines, names or emails.
import type { RoomState } from "../../src/shared/contract.ts";
import type { GraphEdge, GraphNode, GraphStore, NodeKind } from "./ports.ts";

const KINDS: Partial<Record<string, NodeKind>> = { decision: "Decision", todo: "Todo", idea: "Idea" };
const CONTEXT_CHARS = 1500;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Does the text name this label as a whole word (case ignored)? Labels under 3 letters are too vague to count. */
export const names = (text: string, label: string) => label.length >= 3 && new RegExp(`(^|\\W)${esc(label)}($|\\W)`, "i").test(text);

/** The room's whole part of the graph, rebuilt from RoomState. */
export function roomGraph(team: string, room: RoomState): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const rid = `room:${room.id}`, at = room.transcript[0]?.at ?? room.notes[0]?.at ?? 0;
  const nodes: GraphNode[] = [{ team, id: `team:${team}`, kind: "Team", props: {} }, { team, id: rid, kind: "Room", props: { title: room.title, at } }];
  const edges: GraphEdge[] = [{ team, from: `team:${team}`, to: rid, kind: "OWNS" }];
  const parts: { id: string; label: string }[] = [];
  const repo = room.repo?.status === "ready" ? room.repo : undefined;
  if (repo) {
    const id = `repo:${repo.fullName}`;
    nodes.push({ team, id, kind: "Repo", props: { fullName: repo.fullName, repo: repo.fullName } });
    edges.push({ team, from: `team:${team}`, to: id, kind: "OWNS" }, { team, from: rid, to: id, kind: "MENTIONS" });
    parts.push({ id, label: repo.fullName.split("/")[1] });
    for (const c of repo.map?.nodes ?? []) {
      const cid = `component:${repo.fullName}:${c.label.toLowerCase()}`; // map ids differ per read; labels name the part
      nodes.push({ team, id: cid, kind: "Component", props: { label: c.label, kind: c.kind, repo: repo.fullName, ...c.path && { path: c.path } } });
      edges.push({ team, from: id, to: cid, kind: "OWNS" });
      parts.push({ id: cid, label: c.label });
    }
  }
  for (const p of room.participants) if (p.userId) {
    nodes.push({ team, id: `person:${p.userId}`, kind: "Person", props: {} });
    edges.push({ team, from: `person:${p.userId}`, to: rid, kind: "MENTIONS" });
  }
  for (const n of room.notes) {
    const kind = KINDS[n.kind]; if (!kind) continue;
    const id = `note:${room.id}:${n.id}`; // note ids are only unique within a room (replays reuse them)
    nodes.push({ team, id, kind, props: { text: n.text, at: n.at, room: room.id, roomTitle: room.title } });
    edges.push({ team, from: id, to: rid, kind: "DECIDED_IN" });
    for (const p of parts) if (names(n.text, p.label)) edges.push({ team, from: id, to: p.id, kind: "ABOUT" });
  }
  for (const d of room.drawings ?? []) {
    const id = `drawing:${room.id}:${d.id}`;
    nodes.push({ team, id, kind: "Drawing", props: { title: d.title, version: d.version, at: d.updatedAt, room: room.id } });
    edges.push({ team, from: id, to: rid, kind: "DECIDED_IN" });
  }
  return { nodes, edges };
}

/** What changes the graph; anything else (a transcript line, a vote) is skipped. */
const signature = (r: RoomState) => JSON.stringify([r.title, r.notes.map((n) => [n.id, n.kind, n.text]), (r.drawings ?? []).map((d) => [d.id, d.title, d.version]),
  r.repo?.status === "ready" ? [r.repo.fullName, r.repo.map] : null, r.participants.map((p) => p.userId ?? "")]);

export function createMemorySync(opts: { store: GraphStore; team: string; delayMs?: number; retryMs?: number; log?: (e: unknown) => void }) {
  const { store, team, delayMs = 2000, retryMs = 30_000, log = (e: unknown) => console.warn("team memory:", e) } = opts;
  const timers = new Map<string, ReturnType<typeof setTimeout>>(), seen = new Map<string, string>();
  const contexts = new Map<string, string[]>(), tracked = new Map<string, RoomState>(), repoOf = new Map<string, string>();
  let chain: Promise<void> = Promise.resolve();
  /** One write at a time, so a room's rewrite and its deletion never interleave. */
  const queue = (job: () => Promise<void>) => (chain = chain.then(job).catch(log));

  async function write(room: RoomState): Promise<void> {
    const g = roomGraph(team, room);
    await store.removeRoom(team, room.id);
    await store.upsertNodes(g.nodes);
    await store.upsertEdges(g.edges);
    const was = repoOf.get(room.id); tracked.set(room.id, room);
    if (room.repo?.status === "ready") repoOf.set(room.id, room.repo.fullName); else repoOf.delete(room.id);
    await refresh(was, repoOf.get(room.id));
  }
  /** Every room on these repos gets a fresh block, so an edit or removal in one room reaches the others' next turn. */
  async function refresh(...repos: (string | undefined)[]): Promise<void> {
    for (const [id, r] of tracked) if (repos.includes(repoOf.get(id))) contexts.set(id, await decidedBefore(r));
  }
  /** Decisions from the team's other rooms about this room's repo and its parts, newest first, within ~1,500 chars. */
  async function decidedBefore(room: RoomState): Promise<string[]> {
    if (room.repo?.status !== "ready") return [];
    const hits = await store.match(team, { from: { kind: "Decision" }, edge: "ABOUT", to: { where: { repo: room.repo.fullName } } }, 100);
    const out = ["What the team decided before about these parts (from the team's other rooms):"], done = new Set<string>();
    for (const m of hits) {
      if (m.from.props.room === room.id || done.has(m.from.id)) continue;
      const line = `- ${m.from.props.text} (about ${m.to.props.label ?? m.to.props.fullName}; "${m.from.props.roomTitle}", ${new Date(Number(m.from.props.at)).toISOString().slice(0, 10)})`;
      if (out.join("\n").length + line.length > CONTEXT_CHARS) break;
      out.push(line); done.add(m.from.id);
    }
    return out.length > 1 ? out : [];
  }

  return {
    /** Every room change: rewrites the room's graph after a quiet moment, if anything graph-worthy changed. */
    onChange(room: RoomState): void {
      clearTimeout(timers.get(room.id));
      timers.set(room.id, setTimeout(() => {
        timers.delete(room.id);
        const sig = signature(room);
        // A failed write forgets its signature, so the room's next change writes it all again.
        if (seen.get(room.id) !== sig) { seen.set(room.id, sig); void queue(() => write(room).catch((e) => { seen.delete(room.id); throw e; })); }
      }, delayMs).unref());
    },
    /** #119: the room is being deleted: its Room node, notes, drawings and their edges go too. */
    forget(roomId: string): Promise<void> {
      clearTimeout(timers.get(roomId)); timers.delete(roomId); seen.delete(roomId); contexts.delete(roomId); tracked.delete(roomId);
      const was = repoOf.get(roomId); repoOf.delete(roomId);
      // A deleted room must leave the graph: retried until the store takes it (and prune catches it after a restart).
      const attempt = (): Promise<void> => queue(async () => {
        try { await store.removeRoom(team, roomId); } catch (e) { setTimeout(attempt, retryMs).unref(); throw e; }
        await refresh(was);
      });
      return attempt();
    },
    /** At startup: removes every Room (and what was made from it) whose room no longer exists, e.g. deleted while the store was down. */
    prune(live: string[]): Promise<void> {
      return queue(async () => {
        for (const m of await store.match(team, { from: { kind: "Team" }, edge: "OWNS", to: { kind: "Room" } }, 500)) {
          const id = m.to.id.slice("room:".length);
          if (!live.includes(id)) await store.removeRoom(team, id);
        }
      });
    },
    /** The Architect's block for this room (empty until its repo is ready and the team decided something about it). */
    context: (roomId: string): string[] => contexts.get(roomId) ?? [],
    idle: () => chain, // resolves once queued writes are done (tests, shutdown)
  };
}
