// Plays a recorded conversation (and its recorded agent outputs) into a room, so the demo
// runs with no mic and no model. Talks only to RoomOps; never to the coordinator.
import type { AgentState, Note, SkeletonElement } from "../../src/shared/contract.ts";
import type { RoomOps } from "../ports.ts";
import { SCRIPTS, type DemoEvent, type DemoNote, type DemoScript } from "./demo.ts";

export type SetTimer = (fn: () => void, ms: number) => unknown;

/** speed: 2 plays twice as fast (default 1). setTimer: injectable for tests. */
export interface ReplayOptions { speed?: number; setTimer?: SetTimer }

export interface Replay {
  /** Plays the named script into the room. Restarts it if one is already playing there. */
  (roomId: string, script: string): void;
  isReplaying(roomId: string): boolean;
  /** #215: the recorded app behind a build card this replay proposed, so approving it builds offline. */
  recordedPage(proposalId: string): string | undefined;
  stop(roomId: string): void;
}

/** Delays (ms after an event's start) for the agent's status changes. */
export const INTERRUPTED_MS = 700;
const DRAWING_MS = 1800;
export const DONE_MS = 3600;
/** Each new drawing goes this far to the right of the previous one. */
export const DRAWING_SPACING = 1000;

type Step = { at: number; run: () => void };

export function createReplay(rooms: RoomOps, opts: ReplayOptions = {}): Replay {
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const setTimer: SetTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const runs = new Map<string, number>(); // roomId -> current run token
  const pending = new Map<string, number>(); // roomId -> steps left in that run
  let nextRun = 0;
  const pages = new Map<string, string>(); // build card id -> recorded page

  const play = ((roomId: string, scriptName: string) => {
    const script = Object.hasOwn(SCRIPTS, scriptName) ? SCRIPTS[scriptName] : undefined;
    if (!script) throw new Error("unknown script");
    const run = ++nextRun;
    runs.set(roomId, run);
    const steps = buildSteps(rooms, roomId, script, `r${run}`, (id, page) => pages.set(id, page));
    pending.set(roomId, steps.length);
    for (const step of steps) {
      setTimer(() => {
        if (runs.get(roomId) !== run) return;
        try { step.run(); } finally {
          const left = (pending.get(roomId) ?? 1) - 1;
          pending.set(roomId, left);
          if (left <= 0) { runs.delete(roomId); pending.delete(roomId); }
        }
      }, step.at / speed);
    }
  }) as Replay;
  play.isReplaying = (roomId) => runs.has(roomId);
  play.recordedPage = (proposalId) => pages.get(proposalId);
  play.stop = (roomId) => { runs.delete(roomId); pending.delete(roomId); };
  return play;
}

function buildSteps(rooms: RoomOps, roomId: string, script: DemoScript, runId: string, onPage: (proposalId: string, page: string) => void): Step[] {
  const said: string[] = [];
  let noteSeq = 0;
  let drawings = 0;
  const agent = (id: string, state: AgentState, task?: string) => {
    const a = script.agents.find((x) => x.id === id);
    if (a) rooms.setAgent(roomId, { ...a, state, task, updatedAt: Date.now() });
  };
  const toNotes = (notes: DemoNote[] = []): Note[] =>
    notes.map((n) => ({ ...n, id: `${runId}-n${++noteSeq}`, at: Date.now() }));

  const steps: Step[] = [{ at: 0, run: () => script.agents.forEach((a) => agent(a.id, "listening")) }];
  for (const line of script.lines) {
    steps.push({ at: line.at, run: () => { said.push(line.text); rooms.addUtterance(roomId, line.speaker, line.text); } });
  }
  for (const ev of script.events) {
    const start = ev.at + (ev.interrupt ? INTERRUPTED_MS : 0);
    if (ev.interrupt) steps.push({ at: ev.at, run: () => agent(ev.agentId, "interrupted", ev.task) });
    steps.push({ at: start, run: () => agent(ev.agentId, "thinking", ev.task) });
    if (ev.proposal) {
      const offsetX = DRAWING_SPACING * drawings++;
      if (ev.proposal.elements.length) steps.push({ at: start + DRAWING_MS, run: () => agent(ev.agentId, "drawing", ev.task) });
      steps.push({ at: start + DONE_MS, run: () => emitProposal(ev, offsetX) });
    } else {
      steps.push({ at: start + DONE_MS, run: () => { rooms.addNotes(roomId, toNotes(ev.notes)); agent(ev.agentId, "listening"); } });
    }
  }
  // Stable sort keeps script order for steps at the same time.
  return steps.sort((a, b) => a.at - b.at);

  function emitProposal(ev: DemoEvent, offsetX: number) {
    const p = ev.proposal!;
    const id = (x: string) => `${runId}-${x}`;
    const elements = p.elements.map((el): SkeletonElement => ({
      ...el,
      x: el.x + offsetX,
      ...(el.id ? { id: id(el.id) } : {}),
      ...(el.start ? { start: { id: id(el.start.id) } } : {}),
      ...(el.end ? { end: { id: id(el.end.id) } } : {}),
    }));
    const made = rooms.addProposal(roomId, {
      agentId: ev.agentId, kind: p.kind, title: p.title, summary: p.summary,
      elements, notes: toNotes(p.notes), basedOn: said.slice(-3),
    });
    if (p.page) onPage(made.id, p.page);
    agent(ev.agentId, "waiting", "Waiting for approval");
  }
}
