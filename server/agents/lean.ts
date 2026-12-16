// Lean drawing agents (#223): the model says what to draw, a layout engine draws it. Used only in lean rooms.
import type { Drawing, SkeletonElement } from "../../src/shared/contract.ts";
import { type AgentOutput, agentById, DRAW_COMMON, drawingHead, extractJson, JSON_ONLY, str } from "./agents.ts";
import { type GraphEdge, type GraphNode, graphFromElements, layoutGraph, MAX_NODES, type NodeShape } from "./graphLayout.ts";

/** An agent's lean variant: its system prompt, how it is shown its own drawings, and how its reply becomes elements. */
export interface LeanDef { system: string; drawing: (d: Drawing, canvas: SkeletonElement[]) => string; parse: (raw: string) => AgentOutput | null }

const SHAPES: NodeShape[] = ["box", "db", "actor", "decision"];
type Raw = Record<string, unknown>;

const architect: LeanDef = {
  system: `You are Architect. You describe the system architecture or user flow the team is describing as a graph; the server draws it. Nodes are its boxes: a unique id, a label of at most 4 words and a shape: "box" (service or step, the default), "db" (database, store or queue), "actor" (a user or an outside system) or "decision" (a yes/no step in a flow). Edges are arrows from one node id to another, with an optional label of at most 3 words. Use 3-${MAX_NODES} nodes. ${DRAW_COMMON} ${JSON_ONLY} Shape: {"revises"?:"d1","kind":"architecture"|"flow","title":"...","summary":"1-2 sentences","basedOn":["id"],"nodes":[{"id":"api","label":"API","shape"?:"box"}],"edges":[{"from":"web","to":"api","label"?:"HTTPS"}]}`,
  drawing: (d, canvas) => {
    const els = d.elementIds.map((id) => canvas.find((e) => e.id === id)).filter((e): e is SkeletonElement => !!e);
    return `Drawing ${d.id} "${d.title}" v${d.version}: ${JSON.stringify(graphFromElements(els))}`;
  },
  parse: (raw) => {
    const o = extractJson(raw) as Raw | undefined;
    if (!o || typeof o !== "object") return null;
    if (o.none === true) return { type: "none" };
    const list = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
    const nodes: GraphNode[] = list(o.nodes).filter((n) => str(n.id) && str(n.label))
      .map((n) => ({ id: n.id as string, label: (n.label as string).trim().slice(0, 60), ...(SHAPES.includes(n.shape as NodeShape) ? { shape: n.shape as NodeShape } : {}) }))
      .filter((n, i, all) => all.findIndex((m) => m.id === n.id) === i);
    const edges: GraphEdge[] = list(o.edges).filter((e) => str(e.from) && str(e.to))
      .map((e) => ({ from: e.from as string, to: e.to as string, ...(str(e.label) ? { label: e.label.trim().slice(0, 40) } : {}) }));
    if (!str(o.title) || nodes.length < 2) return null;
    return { type: "drawing", drawing: drawingHead(agentById("architect"), o, o.title, layoutGraph({ nodes, edges })) };
  },
};

/** Agents with a lean variant, by agent id; the others run as in full mode. */
export const LEAN: Record<string, LeanDef> = { architect };
