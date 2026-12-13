// #92: the existing repo as context (agent prompts and the build brief) and as the Architect's "Current architecture".
import { randomUUID } from "node:crypto";
import type { RepoMap, RoomRepo, RoomState, SkeletonElement } from "../../src/shared/contract.ts";
import type { RoomOps } from "../ports.ts";
import { chooseOrigin } from "../agents/layout.ts";

/** A compact plain-text view of the repo: summary, languages, entry points, then the map's parts and links. */
export function repoContext(repo: RoomRepo | undefined): string[] {
  if (repo?.status !== "ready" || !repo.map) return [];
  const { map } = repo; const label = new Map(map.nodes.map((n) => [n.id, n.label]));
  return [
    `Existing repo the team is extending: ${repo.fullName} (branch ${repo.branch})`,
    ...(repo.summary ? [repo.summary] : []),
    ...(map.languages.length ? [`Languages: ${map.languages.join(", ")}`] : []),
    ...(map.entryPoints.length ? [`Entry points: ${map.entryPoints.join(", ")}`] : []),
    "Parts:", ...map.nodes.map((n) => `- ${n.kind} "${n.label}"${n.path ? ` (${n.path})` : ""}`),
    ...(map.edges.length ? ["Links:", ...map.edges.map((e) => `- "${label.get(e.from)}" -> "${label.get(e.to)}"${e.label ? ` (${e.label})` : ""}`)] : []),
  ];
}

const ROWS: RepoMap["nodes"][number]["kind"][] = ["screen", "service", "module", "external", "datastore"];
const W = 170, H = 60, GAP = 40, ROW = 130, PER_ROW = 5;

/** The map drawn as layers (screens, services, modules, externals, data stores) of labelled boxes joined by arrows. */
export function drawMap(repo: RoomRepo, origin: { x: number; y: number }, prefix = `repo-${randomUUID().slice(0, 8)}`): SkeletonElement[] {
  const els: SkeletonElement[] = []; const ids = new Map<string, string>(); let row = 0;
  for (const kind of ROWS) {
    const nodes = repo.map!.nodes.filter((n) => n.kind === kind);
    for (let i = 0; i < nodes.length; i++) {
      if (i && i % PER_ROW === 0) row++;
      const id = `${prefix}-${els.length}`; ids.set(nodes[i].id, id);
      els.push({ type: kind === "datastore" ? "ellipse" : "rectangle", id, x: origin.x + (i % PER_ROW) * (W + GAP), y: origin.y + row * ROW,
        width: W, height: H, label: { text: nodes[i].label } });
    }
    if (nodes.length) row++;
  }
  for (const e of repo.map!.edges) {
    const a = els.find((x) => x.id === ids.get(e.from)), b = els.find((x) => x.id === ids.get(e.to));
    if (!a || !b) continue;
    const [sx, sy, ex, ey] = [a.x + W / 2, a.y + H, b.x + W / 2, b.y];
    els.push({ type: "arrow", id: `${prefix}-${els.length}`, x: sx, y: sy, points: [[0, 0], [ex - sx, ey - sy]], start: { id: a.id! }, end: { id: b.id! },
      ...(e.label ? { label: { text: e.label } } : {}) });
  }
  return els;
}

/** Once a repo is mapped, the Architect proposes its current architecture; approved like any other drawing. */
export function proposeCurrent(rooms: Pick<RoomOps, "get" | "addProposal">) {
  return (roomId: string, repo: RoomRepo): void => {
    const room: RoomState | undefined = rooms.get(roomId);
    if (!room || !repo.map?.nodes.length) return;
    rooms.addProposal(roomId, { agentId: "architect", kind: "architecture", title: "Current architecture",
      summary: `How ${repo.fullName} is built today, read from its code. Approve it to draw changes against it.`,
      elements: drawMap(repo, chooseOrigin(room.canvas)), notes: [], basedOn: [] });
  };
}
