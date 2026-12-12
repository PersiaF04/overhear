// Decides when each agent runs, keeps one call in flight per agent, and turns replies into room changes.
import { randomUUID } from "node:crypto";
import type { AgentState, Utterance } from "../../src/shared/contract.ts";
import type { Coordinator, RoomOps, RunModel } from "../ports.ts";
import { AGENTS, type AgentDef, type AgentOutput, buildPrompt, parseOutput, routeDirective } from "./agents.ts";
import { chooseOrigin, placeElements } from "./layout.ts";

export interface CoordinatorOptions { batchLines?: number; quietMs?: number; timeoutMs?: number; interruptMs?: number; drawMs?: number }

interface Lane { gen: number; inFlight: boolean; rerun: boolean; directives: Utterance[] }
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

  async function ask(a: AgentDef, system: string, prompt: string): Promise<AgentOutput | null> {
    const first = parseOutput(a, await run({ system, prompt, timeoutMs }));
    if (first) return first;
    const retry = `${prompt}\n\nYour last reply was not valid JSON of the required shape. Reply with the JSON object only.`;
    return parseOutput(a, await run({ system, prompt: retry, timeoutMs }));
  }

  async function start(roomId: string, a: AgentDef): Promise<void> {
    const lane = roomRun(roomId).lanes.get(a.id)!;
    const room = rooms.get(roomId);
    if (!room) return;
    if (lane.inFlight) { lane.rerun = true; return; }
    const gen = ++lane.gen; lane.inFlight = true;
    const directives = lane.directives.slice();
    const origin = freeOrigin(roomId, a.id);
    const n = Math.min(40, room.transcript.filter((u) => !u.directive).length);
    set(roomId, a, "thinking", `Reading the last ${n} lines`);
    let out: AgentOutput | null = null; let failed = false;
    try { out = await ask(a, a.system, buildPrompt(a, room, directives, origin)); } catch { failed = true; }
    if (gen !== lane.gen) return; // interrupted: a newer run owns this lane now
    lane.inFlight = false;
    lane.directives = lane.directives.filter((d) => !directives.includes(d));
    if (failed) set(roomId, a, "waiting", "Model unavailable");
    else apply(roomId, a, out, () => gen === lane.gen);
    if (lane.rerun) { lane.rerun = false; void start(roomId, a); }
  }

  function freeOrigin(roomId: string, agentId: string) {
    const room = rooms.get(roomId);
    if (!room) return { x: 0, y: 0 };
    const others = room.proposals.filter((p) => p.status === "pending" && p.agentId !== agentId).flatMap((p) => p.elements);
    return chooseOrigin(room.canvas.concat(others));
  }

  function apply(roomId: string, a: AgentDef, out: AgentOutput | null, current: () => boolean): void {
    if (out?.type === "notes") {
      const seen = new Set((rooms.get(roomId)?.notes ?? []).map((n) => n.text.toLowerCase()));
      const notes = out.notes.filter((n) => !seen.has(n.text.toLowerCase()) && seen.add(n.text.toLowerCase()))
        .map((n) => ({ id: randomUUID(), kind: n.kind, text: n.text, by: n.by, at: Date.now() }));
      if (notes.length) rooms.addNotes(roomId, notes);
      set(roomId, a, "idle", notes.length ? `Added ${notes.length} notes` : undefined);
    } else if (out?.type === "drawing") {
      const d = out.drawing;
      set(roomId, a, "drawing", d.title);
      setTimeout(() => { // a beat of "drawing" in the agents strip before the card appears
        if (!current()) return;
        const elements = placeElements(d.elements, freeOrigin(roomId, a.id), `${a.id}-${randomUUID().slice(0, 8)}`);
        rooms.addProposal(roomId, { agentId: a.id, kind: d.kind, title: d.title, summary: d.summary, elements, notes: [], basedOn: d.basedOn });
        set(roomId, a, "waiting", `Waiting for approval: ${d.title}`);
      }, drawMs);
    } else set(roomId, a, "idle");
  }

  function runAll(roomId: string): void {
    const r = roomRun(roomId);
    clearTimeout(r.timer); r.timer = undefined; r.fresh = 0;
    for (const a of AGENTS) void start(roomId, a);
  }

  return {
    onUtterance(roomId, u) {
      const r = roomRun(roomId);
      if (u.directive) {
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
    nudge: (roomId) => runAll(roomId),
  };
}
