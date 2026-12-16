// The three agents as data, the prompt they see and a tolerant parser for what they send back.
import type { Drawing, NoteKind, ProposalKind, RoomState, SkeletonElement, Utterance } from "../../src/shared/contract.ts";
import { repoContext } from "../repo/context.ts";
import type { LeanDef } from "./lean.ts";

export interface AgentDef { id: string; name: string; role: string; output: "notes" | "drawing"; kinds: ProposalKind[]; system: string }

export const JSON_ONLY = "Reply with one JSON object only: no prose, no code fences.";
/** What every drawing agent is told about basedOn, none and revises, in either mode. */
export const DRAW_COMMON = "basedOn lists the [ids] of the transcript lines you used. If nothing in the conversation is worth drawing, reply {\"none\":true}. When the conversation changes what one of your drawings shows, add \"revises\":\"<its drawing id>\" and return its whole new version; for a new idea leave revises out.";
const DRAW_RULES = `Elements are Excalidraw skeletons: {type:"rectangle"|"ellipse"|"diamond"|"text"|"arrow"|"line", id, x, y, width?, height?, label?:{text}, text?, points?:[[0,0],[dx,dy]], start?:{id}, end?:{id}}. Use 8-25 elements inside a 900x600 box with top-left at the given origin. ${DRAW_COMMON}`;

export const AGENTS: AgentDef[] = [
  { id: "scribe", name: "Scribe", role: "Takes notes", output: "notes", kinds: ["notes"],
    system: `You are Scribe, a silent note-taker for a hackathon team. From the transcript, extract NEW ideas, decisions, questions and todos not already in the notes. Each note at most 15 words; by = the speaker's name. Also watch the room: when people disagree, argue, talk past each other or sound confused, add ONE "flag" note (at most 25 words) naming each side and a concrete next step, e.g. "Persia wants X, Sam wants Y. Decide before building?" (by = the people involved, e.g. "Persia & Sam"). Never flag a disagreement that was already settled or already flagged. ${JSON_ONLY} Shape: {"notes":[{"kind":"idea"|"decision"|"question"|"todo"|"flag","text":"...","by":"Name"}]} (empty array if nothing new).` },
  { id: "sketcher", name: "Sketcher", role: "Draws UI mockups", output: "drawing", kinds: ["mockup"],
    system: `You are Sketcher. You draw a lo-fi wireframe of the product screen the team is describing: a screen frame, header, buttons, inputs, lists, as labelled rectangles and text. ${DRAW_RULES} ${JSON_ONLY} Shape: {"revises"?:"d1","title":"...","summary":"1-2 sentences","basedOn":["id"],"elements":[...]}` },
  { id: "architect", name: "Architect", role: "Draws architecture and flows", output: "drawing", kinds: ["architecture", "flow"],
    system: `You are Architect. You draw the system architecture or user flow the team is describing: labelled boxes (rectangle with label.text and a unique id) joined by arrows whose start/end {id} name the boxes; arrows may carry label.text. ${DRAW_RULES} ${JSON_ONLY} Shape: {"revises"?:"d1","kind":"architecture"|"flow","title":"...","summary":"1-2 sentences","basedOn":["id"],"elements":[...]}` },
];

export function agentById(id: string): AgentDef {
  const a = AGENTS.find((x) => x.id === id);
  if (!a) throw new Error(`unknown agent ${id}`);
  return a;
}

/** Which agent an instruction is for. */
export function routeDirective(text: string): string {
  const t = text.toLowerCase();
  if (/\b(architecture|diagram|flow|backend|system)/.test(t)) return "architect";
  if (/\b(draw|screen|mockup|ui|page)/.test(t)) return "sketcher";
  if (/\b(note|remember|decision|todo)/.test(t)) return "scribe";
  return "sketcher";
}

export function canvasSummary(canvas: SkeletonElement[]): string {
  const labels = canvas.map((e) => e.label?.text ?? e.text).filter((s): s is string => !!s);
  return canvas.length ? `${canvas.length} elements: ${labels.slice(0, 30).join(", ")}` : "empty";
}

const num = (v: unknown) => (typeof v === "number" ? Math.round(v) : "?");

/** #93: one approved drawing in full, compact: ids, labels, positions and arrow ends (at most 60 elements). */
export function drawingSummary(d: Drawing, canvas: SkeletonElement[]): string {
  const els = d.elementIds.map((id) => canvas.find((e) => e.id === id)).filter((e): e is SkeletonElement => !!e).slice(0, 60);
  const line = (e: SkeletonElement) => {
    const label = e.label?.text ?? e.text;
    const ends = e.start || e.end ? ` ${e.start?.id ?? "?"}->${e.end?.id ?? "?"}` : "";
    return `  ${e.id} ${e.type}${label ? ` "${label}"` : ""} @${num(e.x)},${num(e.y)}${e.width || e.height ? ` ${num(e.width)}x${num(e.height)}` : ""}${ends}`;
  };
  return [`Drawing ${d.id} "${d.title}" v${d.version}:`, ...els.map(line)].join("\n");
}

export function buildPrompt(agent: AgentDef, room: RoomState, directives: Utterance[], origin = { x: 0, y: 0 }, memory: string[] = [], lean?: LeanDef): string {
  const lines = room.transcript.filter((u) => !u.directive && !u.ignored).slice(-40);
  const pending = room.proposals.find((p) => p.agentId === agent.id && p.status === "pending");
  return [
    ...directives.map((d) => `Instruction from ${d.speakerName}: ${d.text}`),
    "Transcript:", ...lines.map((u) => `[${u.id}] ${u.speakerName}: ${u.text}`),
    "Notes:", ...(room.notes.length ? room.notes.slice(-30).map((n) => `- (${n.kind}) ${n.text}`) : ["none"]),
    `Canvas: ${canvasSummary(room.canvas)}`,
    ...repoContext(room.repo), // #92: draw against the team's real system
    ...memory, // #95: what the team decided before about these parts
    ...(agent.output === "drawing" ? yourDrawings(agent, room, lean) : []),
    pending ? `Your pending proposal: ${pending.title}${pending.revises ? ` (revises ${pending.revises})` : ""} (replace it only with something better)` : "",
    agent.output === "drawing" && !lean ? `Origin: x=${origin.x}, y=${origin.y}` : "",
  ].filter(Boolean).join("\n");
}

/** lean: each drawing as the engine's input (#228: a graph), not as coordinates. */
function yourDrawings(agent: AgentDef, room: RoomState, lean?: LeanDef): string[] {
  const mine = (room.drawings ?? []).filter((d) => d.agentId === agent.id).slice(-4);
  return mine.length ? ["Your approved drawings (revise one only when the conversation changes it):", ...mine.map((d) => (lean ?? { drawing: drawingSummary }).drawing(d, room.canvas))] : [];
}

/** Strips code fences and takes the outermost {...}. */
export function extractJson(raw: string): unknown {
  const s = raw.replace(/```(?:json)?/gi, "");
  const a = s.indexOf("{"); const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return undefined;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return undefined; }
}

export interface ParsedNote { kind: NoteKind; text: string; by?: string }
export interface ParsedDrawing { revises?: string; kind: ProposalKind; title: string; summary: string; basedOn: string[]; elements: SkeletonElement[] }
export type AgentOutput = { type: "notes"; notes: ParsedNote[] } | { type: "drawing"; drawing: ParsedDrawing } | { type: "none" };

const KINDS = ["idea", "decision", "question", "todo", "flag"];
const TYPES = ["rectangle", "ellipse", "diamond", "text", "arrow", "line"];
export const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isEl = (e: unknown): e is SkeletonElement => {
  const o = e as SkeletonElement;
  const pts = o?.points;
  const okPts = pts === undefined || (Array.isArray(pts) && pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)));
  return !!o && TYPES.includes(o.type) && Number.isFinite(o.x) && Number.isFinite(o.y) && okPts;
};

/** Validated output, or null when the reply is unusable. */
export function parseOutput(agent: AgentDef, raw: string): AgentOutput | null {
  const o = extractJson(raw) as Record<string, unknown> | undefined;
  if (!o || typeof o !== "object") return null;
  if (o.none === true) return { type: "none" };
  if (agent.output === "notes") {
    if (!Array.isArray(o.notes)) return null;
    const notes = (o.notes as Record<string, unknown>[])
      .filter((n) => n && KINDS.includes(n.kind as string) && str(n.text))
      .map((n) => ({ kind: n.kind as NoteKind, text: (n.text as string).trim().split(/\s+/).slice(0, n.kind === "flag" ? 30 : 15).join(" "), by: str(n.by) ? n.by : undefined }));
    return { type: "notes", notes };
  }
  const els = Array.isArray(o.elements) ? o.elements.filter(isEl) : [];
  if (!str(o.title) || els.length < 3) return null;
  return { type: "drawing", drawing: drawingHead(agent, o, o.title, els.slice(0, 40)) };
}

/** A drawing reply's fields other than what it draws: kind, summary, basedOn and revises. */
export function drawingHead(agent: AgentDef, o: Record<string, unknown>, title: string, elements: SkeletonElement[]): ParsedDrawing {
  const kind = agent.kinds.includes(o.kind as ProposalKind) ? (o.kind as ProposalKind) : agent.kinds[0];
  const basedOn = Array.isArray(o.basedOn) ? o.basedOn.filter(str) : [];
  const revises = str(o.revises) ? o.revises.trim() : undefined;
  return { ...(revises ? { revises } : {}), kind, title, summary: str(o.summary) ? o.summary : "", basedOn, elements };
}
