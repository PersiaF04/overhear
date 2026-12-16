// Lean drawing agents (#223): the model says what to draw, a layout engine draws it. Used only in lean rooms.
import type { Drawing, RoomState, SkeletonElement, Utterance } from "../../src/shared/contract.ts";
import { type AgentOutput, agentById, DRAW_COMMON, drawingHead, extractJson, JSON_ONLY, str } from "./agents.ts";
import { type GraphEdge, type GraphNode, graphFromElements, layoutGraph, MAX_NODES, type NodeShape } from "./graphLayout.ts";
import { fromTemplate } from "./templates.ts";
import { type Component, COMPONENT_TYPES, MAX_ITEMS, screenFromElements, wireframe } from "./wireframe.ts";

/** An agent's lean variant: its system prompt, how it is shown its own drawings, and how its reply becomes elements.
 * template (#230): a drawing from the new lines with no model call, or null to ask the model; batch runs only. */
export interface LeanDef { system: string; drawing: (d: Drawing, canvas: SkeletonElement[]) => string; parse: (raw: string) => AgentOutput | null;
  template?: (room: RoomState, lines: Utterance[]) => AgentOutput | null }

const SHAPES: NodeShape[] = ["box", "db", "actor", "decision"];
type Raw = Record<string, unknown>;
const list = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
/** A drawing's elements on the canvas, in order. */
const own = (d: Drawing, canvas: SkeletonElement[]) => d.elementIds.map((id) => canvas.find((e) => e.id === id)).filter((e): e is SkeletonElement => !!e);

const architect: LeanDef = {
  system: `You are Architect. You describe the system architecture or user flow the team is describing as a graph; the server draws it. Nodes are its boxes: a unique id, a label of at most 4 words and a shape: "box" (service or step, the default), "db" (database, store or queue), "actor" (a user or an outside system) or "decision" (a yes/no step in a flow). Edges are arrows from one node id to another, with an optional label of at most 3 words. Use 3-${MAX_NODES} nodes. ${DRAW_COMMON} ${JSON_ONLY} Shape: {"revises"?:"d1","kind":"architecture"|"flow","title":"...","summary":"1-2 sentences","basedOn":["id"],"nodes":[{"id":"api","label":"API","shape"?:"box"}],"edges":[{"from":"web","to":"api","label"?:"HTTPS"}]}`,
  drawing: (d, canvas) => `Drawing ${d.id} "${d.title}" v${d.version}: ${JSON.stringify(graphFromElements(own(d, canvas)))}`,
  parse: (raw) => {
    const o = extractJson(raw) as Raw | undefined;
    if (!o || typeof o !== "object") return null;
    if (o.none === true) return { type: "none" };
    const nodes: GraphNode[] = list(o.nodes).filter((n) => str(n.id) && str(n.label))
      .map((n) => ({ id: n.id as string, label: (n.label as string).trim().slice(0, 60), ...(SHAPES.includes(n.shape as NodeShape) ? { shape: n.shape as NodeShape } : {}) }))
      .filter((n, i, all) => all.findIndex((m) => m.id === n.id) === i);
    const edges: GraphEdge[] = list(o.edges).filter((e) => str(e.from) && str(e.to))
      .map((e) => ({ from: e.from as string, to: e.to as string, ...(str(e.label) ? { label: e.label.trim().slice(0, 40) } : {}) }));
    if (!str(o.title) || nodes.length < 2) return null;
    return { type: "drawing", drawing: drawingHead(agentById("architect"), o, o.title, layoutGraph({ nodes, edges })) };
  },
};

const TYPES: readonly string[] = COMPONENT_TYPES;

const sketcher: LeanDef = {
  system: `You are Sketcher. You describe the product screen the team is describing as a lo-fi wireframe: its components from top to bottom; the server draws them. Types: "header" (title bar), "nav" (top links), "tabs", "search", "input" (a form field), "button", "list" (rows), "card" (a box with a title and a few lines), "image", "text" (a short sentence), "chart" and "bottomNav" (a mobile tab bar). label is what it shows, at most 6 words; items are its rows, tabs, links or lines, at most ${MAX_ITEMS} of at most 3 words each. Use 3-10 components. device is "desktop" for a website, dashboard or desktop app, else "mobile". ${DRAW_COMMON} ${JSON_ONLY} Shape: {"revises"?:"d1","title":"...","summary":"1-2 sentences","basedOn":["id"],"device":"mobile"|"desktop","components":[{"type":"header","label"?:"Inbox","items"?:["..."]}]}`,
  drawing: (d, canvas) => `Drawing ${d.id} "${d.title}" v${d.version}: ${JSON.stringify(screenFromElements(own(d, canvas)))}`,
  parse: (raw) => {
    const o = extractJson(raw) as Raw | undefined;
    if (!o || typeof o !== "object") return null;
    if (o.none === true) return { type: "none" };
    const components: Component[] = list(o.components).filter((c) => TYPES.includes(c.type as string)).map((c) => {
      const items = Array.isArray(c.items) ? c.items.filter(str).map((t) => t.trim().slice(0, 40)).slice(0, MAX_ITEMS) : [];
      return { type: c.type as Component["type"], ...(str(c.label) ? { label: c.label.trim().slice(0, 60) } : {}), ...(items.length ? { items } : {}) };
    });
    if (!str(o.title) || components.length < 2) return null;
    const elements = wireframe({ device: o.device === "desktop" ? "desktop" : "mobile", components });
    return { type: "drawing", drawing: drawingHead(agentById("sketcher"), o, o.title, elements) };
  },
  template: fromTemplate,
};

/** Agents with a lean variant, by agent id; the others run as in full mode. */
export const LEAN: Record<string, LeanDef> = { architect, sketcher };
