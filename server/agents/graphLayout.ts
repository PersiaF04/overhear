// Lean Architect (#228): the model names boxes and arrows, dagre places them. Out come today's skeleton elements.
import dagre from "@dagrejs/dagre";
import type { SkeletonElement } from "../../src/shared/contract.ts";

export type NodeShape = "box" | "db" | "actor" | "decision";
export interface GraphNode { id: string; label: string; shape?: NodeShape }
export interface GraphEdge { from: string; to: string; label?: string }
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }

export const MAX_NODES = 12;
export const AREA = { w: 900, h: 600 };
const ROW_GAP = 60;
const TYPE = { box: "rectangle", decision: "diamond", db: "ellipse", actor: "ellipse" } as const;
const SHAPE: Record<string, NodeShape> = { rectangle: "box", diamond: "decision", ellipse: "db" };

/** About 8px a character at Excalidraw's default font; long labels wrap onto more lines. */
function size(n: GraphNode): { width: number; height: number } {
  const w = Math.min(200, Math.max(100, n.label.length * 8 + 40));
  const h = Math.max(50, Math.ceil((n.label.length * 8) / (w - 30)) * 24 + 20);
  return n.shape === "decision" ? { width: w + 40, height: h + 30 } : { width: w, height: h };
}

type Pt = { x: number; y: number };

/** Left-to-right layers; a graph wider than the area wraps into rows of whole layers, then shrinks to fit if still too big. */
export function layoutGraph(graph: Graph): SkeletonElement[] {
  const nodes = graph.nodes.slice(0, MAX_NODES);
  const known = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: "LR", nodesep: 30, ranksep: 50, edgesep: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, size(n));
  edges.forEach((e, i) => g.setEdge(e.from, e.to, e.label ? { width: e.label.length * 7, height: 20, labelpos: "c" } : {}, String(i)));
  dagre.layout(g);

  const box = (id: string) => { const b = g.node(id); return { l: b.x - b.width / 2, r: b.x + b.width / 2, t: b.y - b.height / 2, b: b.y + b.height / 2, x: b.x }; };
  // Rows: whole layers (same centre x) in order, a new row when the next layer would pass the area's width.
  const layers = [...new Set(nodes.map((n) => Math.round(g.node(n.id).x)))].sort((a, b) => a - b);
  const rowOf = new Map<number, { row: number; left: number }>();
  let row = 0; let left = Infinity;
  for (const lx of layers) {
    const ids = nodes.filter((n) => Math.round(g.node(n.id).x) === lx).map((n) => box(n.id));
    const l = Math.min(...ids.map((b) => b.l)); const r = Math.max(...ids.map((b) => b.r));
    if (left !== Infinity && r - left > AREA.w) { row++; left = l; }
    if (left === Infinity) left = l;
    rowOf.set(lx, { row, left });
  }
  const height = Math.max(...nodes.map((n) => box(n.id).b), 0);
  const at = (id: string) => rowOf.get(Math.round(g.node(id).x))!;
  const shift = (p: Pt, r: { row: number; left: number }): Pt => ({ x: p.x - r.left, y: p.y + r.row * (height + ROW_GAP) });

  const raw: { el: SkeletonElement; pts: Pt[] }[] = nodes.map((n) => {
    const b = box(n.id); const s = shift({ x: b.l, y: b.t }, at(n.id));
    return { el: { type: TYPE[n.shape ?? "box"], id: `n:${n.id}`, x: s.x, y: s.y, width: b.r - b.l, height: b.b - b.t, label: { text: n.label }, customData: { shape: n.shape ?? "box" } }, pts: [s, { x: s.x + b.r - b.l, y: s.y + b.b - b.t }] };
  });
  edges.forEach((e, i) => {
    const a = at(e.from); const z = at(e.to);
    const f = box(e.from); const t = box(e.to); const down = z.row > a.row;
    // Between rows: straight, from the side of one box that faces the other row to the facing side of the other.
    const pts = a.row === z.row ? (g.edge(e.from, e.to, String(i)).points as Pt[]).map((p) => shift(p, a))
      : [shift({ x: f.x, y: down ? f.b : f.t }, a), shift({ x: t.x, y: down ? t.t : t.b }, z)];
    raw.push({ el: { type: "arrow", id: `e:${i}`, x: 0, y: 0, start: { id: `n:${e.from}` }, end: { id: `n:${e.to}` }, ...(e.label ? { label: { text: e.label } } : {}) }, pts });
  });
  return fit(raw);
}

/** Moves everything to the origin, shrinks it uniformly into the area if needed (no overlaps can appear) and rounds. */
function fit(raw: { el: SkeletonElement; pts: Pt[] }[]): SkeletonElement[] {
  const all = raw.flatMap((r) => r.pts);
  if (!all.length) return [];
  const x0 = Math.min(...all.map((p) => p.x)); const y0 = Math.min(...all.map((p) => p.y));
  const w = Math.max(...all.map((p) => p.x)) - x0; const h = Math.max(...all.map((p) => p.y)) - y0;
  const k = Math.min(1, AREA.w / w, AREA.h / h);
  const px = (p: Pt): Pt => ({ x: Math.round((p.x - x0) * k), y: Math.round((p.y - y0) * k) });
  return raw.map(({ el, pts }) => {
    const o = px(pts[0]);
    if (el.type !== "arrow") { const c = px(pts[1]); return { ...el, ...o, width: c.x - o.x, height: c.y - o.y }; }
    return { ...el, ...o, points: pts.map(px).map((p) => [p.x - o.x, p.y - o.y]) };
  });
}

/** #93 in lean mode: a drawing on the canvas back as a graph (labelled shapes become nodes, bound arrows edges). */
export function graphFromElements(elements: SkeletonElement[]): Graph {
  const ids = new Map<string, string>();
  const nodes: GraphNode[] = [];
  for (const e of elements) {
    if (!e.id || !e.label?.text || !(e.type in SHAPE)) continue;
    const id = `n${nodes.length + 1}`; ids.set(e.id, id);
    const kept = (e.customData as { shape?: string } | undefined)?.shape;
    nodes.push({ id, label: e.label.text, shape: kept && kept in TYPE ? (kept as NodeShape) : SHAPE[e.type] });
  }
  const edges = elements.filter((e) => e.type === "arrow" && ids.has(e.start?.id ?? "") && ids.has(e.end?.id ?? ""))
    .map((e) => ({ from: ids.get(e.start!.id)!, to: ids.get(e.end!.id)!, ...(e.label?.text ? { label: e.label.text } : {}) }));
  return { nodes, edges };
}
