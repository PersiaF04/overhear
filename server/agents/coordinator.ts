// Decides when each agent runs, keeps one call in flight per agent, and turns replies into room changes.
import { randomUUID } from "node:crypto";
import { addressedTo, type AgentState, type Utterance } from "../../src/shared/contract.ts";
import { engineFor } from "../engine.ts";
import type { Coordinator, RoomOps, RunModel } from "../ports.ts";
import { AGENTS, type AgentDef, type AgentOutput, buildPrompt, parseOutput, routeDirective } from "./agents.ts";
import { drawable } from "./gate.ts";
import { LEAN, type LeanDef } from "./lean.ts";
import { chooseOrigin, placeElements, topLeft } from "./layout.ts";

export interface CoordinatorOptions { batchLines?: number; quietMs?: number; timeoutMs?: number; interruptMs?: number; drawMs?: number;
  /** #95: the Architect's "decided before" lines from team memory for this room. */
  memory?: (roomId: string) => string[];
  /** #227: a lean room's batch run skipped by the gate (nothing drawable said), counted for the comparison (#226). */
  onSkip?: (roomId: string, agentId: string) => void }

/** heard: the last transcript line when the lane last ran; the lean gate checks only what came after. An id, not an
 * index, because the transcript is trimmed at its limit (and cleared on delete); an id no longer there means all of it. */
interface Lane { gen: number; inFlight: boolean; rerun: boolean; directives: Utterance[]; heard?: string }
interface RoomRun { fresh: number; timer?: ReturnType<typeof setTimeout>; lanes: Map<string, Lane> }

export function createCoordinator(rooms: RoomOps, run: RunModel, opts: CoordinatorOptions = {}): Coordinator {
  const { batchLines = 3, quietMs = 8000, timeoutMs = 25000, interruptMs = 1000, drawMs = 800 } = opts;
  const state = new Map<string, RoomRun>();

  const set = (roomId: string, a: AgentDef, s: AgentState, task?: string) =>
    rooms.setAgent(roomId, { id: a.id, name: a.name, role: a.role, state: s, task, updatedAt: Date.now() });

  function roomRun(roomId: string): RoomRun {
    let r = state.get(roomId);
    if (!r) {
      r = { fresh: 0, lanes: new Map(AGENTS.map((a) => [a.id, { gen: 0, inFlight: false, rerun: false, directives: [] }])) };
      state.set(roomId, r);
      for (const a of AGENTS) set(roomId, a, "listening");
    }
    return r;
  }

  /** One call, plus one retry on an unusable reply unless a directive has made this run stale. */
  async function ask(a: AgentDef, prompt: string, current: () => boolean, roomId?: string, lean?: LeanDef): Promise<AgentOutput | null> {
    const system = lean?.system ?? a.system;
    const parse = (raw: string) => (lean ? lean.parse(raw) : parseOutput(a, raw));
    const first = parse(await run({ system, prompt, timeoutMs, roomId, purpose: "agent", agentId: a.id }));
    if (first || !current()) return first;
    const retry = `${prompt}\n\nYour last reply was not valid JSON of the required shape. Reply with the JSON object only.`;
    return parse(await run({ system, prompt: retry, timeoutMs, roomId, purpose: "agent", agentId: a.id }));
  }

  // RunModel has no cancel, so an interrupted call is left to finish (bounded by timeoutMs) and ignored.
  // force: a nudge ("run the agents now") is asked for, so like a directive it passes the lean gate.
  async function start(roomId: string, a: AgentDef, force = false): Promise<void> {
    const lane = roomRun(roomId).lanes.get(a.id)!;
    const room = rooms.get(roomId);
    if (!room) return;
    if (lane.inFlight) { lane.rerun = true; return; }
    const directives = lane.directives.filter((d) => !d.ignored); // a voice muted after queueing loses its command
    const heard = room.transcript.slice(room.transcript.findIndex((u) => u.id === lane.heard) + 1).filter((u) => !u.directive && !u.ignored);
    // #227: no call and no "thinking"; the chip keeps what it showed (listening until the agent's first run).
    if (!force && !directives.length && engineFor(room) === "lean" && !drawable(a.id, heard.map((u) => u.text))) { opts.onSkip?.(roomId, a.id); return; }
    lane.heard = room.transcript.at(-1)?.id;
    const gen = ++lane.gen; lane.inFlight = true;
    const current = () => gen === lane.gen;
    const n = Math.min(40, room.transcript.filter((u) => !u.directive && !u.ignored).length);
    set(roomId, a, "thinking", `Reading the last ${n} lines`);
    try {
      // #93: the drawings as the agent saw them; a revision of one that changed meanwhile is rejected as overtaken.
      const seen = new Map((room.drawings ?? []).filter((d) => d.agentId === a.id).map((d) => [d.id, d.elementIds.slice()]));
      const lean = engineFor(room) === "lean" ? LEAN[a.id] : undefined; // #228: a lean variant, if the agent has one
      // #230: a common screen asked for in so many words is drawn from a template, no model call; a directive never is.
      const out = (!directives.length && lean?.template?.(room, heard)) || await ask(a, buildPrompt(a, room, directives, freeOrigin(roomId, a.id), a.id === "architect" ? opts.memory?.(roomId) : undefined, lean), current, roomId, lean);
      if (!current()) return;
      await apply(roomId, a, out, current, seen);
    } catch {
      if (current()) set(roomId, a, "waiting", "Model unavailable");
    }
    if (!current()) return; // interrupted: a newer run owns this lane now
    lane.directives = lane.directives.filter((d) => !d.ignored && !directives.includes(d));
    lane.inFlight = false;
    if (lane.rerun) { lane.rerun = false; void start(roomId, a); }
  }

  function freeOrigin(roomId: string, agentId: string) {
    const room = rooms.get(roomId);
    if (!room) return { x: 0, y: 0 };
    const others = room.proposals.filter((p) => p.status === "pending" && p.agentId !== agentId).flatMap((p) => p.elements);
    return chooseOrigin(room.canvas.concat(others));
  }

  async function apply(roomId: string, a: AgentDef, out: AgentOutput | null, current: () => boolean, seen = new Map<string, string[]>()): Promise<void> {
    if (out?.type === "notes") {
      const seen = new Set((rooms.get(roomId)?.notes ?? []).map((n) => n.text.toLowerCase()));
      const notes = out.notes.filter((n) => !seen.has(n.text.toLowerCase()) && seen.add(n.text.toLowerCase()))
        .map((n) => ({ id: randomUUID(), kind: n.kind, text: n.text, by: n.by, at: Date.now() }));
      if (notes.length) rooms.addNotes(roomId, notes);
      set(roomId, a, "idle", notes.length ? `Added ${notes.length} notes` : undefined);
    } else if (out?.type === "drawing") {
      const d = out.drawing;
      set(roomId, a, "drawing", d.title);
      await new Promise((r) => setTimeout(r, drawMs)); // a beat of "drawing" before the card appears
      if (!current()) return;
      const canvas = rooms.get(roomId)?.canvas ?? [];
      const seenIds = d.revises ? seen.get(d.revises) : undefined; // unknown or another agent's drawing: a new one
      const before = seenIds?.map((id) => canvas.find((e) => e.id === id)).filter((e) => !!e);
      const origin = before?.length ? topLeft(before) : freeOrigin(roomId, a.id);
      const elements = placeElements(d.elements, origin, `${a.id}-${randomUUID().slice(0, 8)}`);
      const revision = seenIds && before ? { revises: d.revises, before } : {};
      const p = rooms.addProposal(roomId, { agentId: a.id, kind: d.kind, title: d.title, summary: d.summary, elements, notes: [], basedOn: d.basedOn, ...revision });
      if (p.status === "pending") set(roomId, a, "waiting", `Waiting for approval: ${d.title}`);
      else set(roomId, a, "idle", p.summary);
    } else set(roomId, a, "idle");
  }

  function runAll(roomId: string, force = false): void {
    const r = roomRun(roomId);
    clearTimeout(r.timer); r.timer = undefined; r.fresh = 0;
    for (const a of AGENTS) void start(roomId, a, force);
  }

  return {
    onUtterance(roomId, u) {
      const r = roomRun(roomId);
      if (u.directive) {
        if (addressedTo(u.text)?.role !== "helper") return; // #212: "Engineer, …" is for the builder, never the drawing agents
        const a = AGENTS.find((x) => x.id === routeDirective(u.text))!;
        const lane = r.lanes.get(a.id)!;
        lane.gen++; lane.inFlight = false; lane.rerun = false; lane.directives.push(u);
        set(roomId, a, "interrupted", `Instruction from ${u.speakerName}`);
        setTimeout(() => void start(roomId, a), interruptMs);
        return;
      }
      if (++r.fresh >= batchLines) return runAll(roomId);
      clearTimeout(r.timer);
      r.timer = setTimeout(() => runAll(roomId), quietMs);
    },
    nudge: (roomId) => runAll(roomId, true),
  };
}
