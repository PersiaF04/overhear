// In-memory room store. Every mutation bumps version and notifies SSE subscribers.
import { randomUUID, randomInt, randomBytes, timingSafeEqual } from "node:crypto";
import { isDirective } from "../src/shared/contract.ts";
import type { AgentStatus, ApprovalMode, BuildState, Note, Participant, Proposal, RoomState, Utterance, Vote } from "../src/shared/contract.ts";
import type { Coordinator, NewProposal, RoomOps } from "./ports.ts";
import { debouncedSaver, restored, type RoomStore } from "./persist/rooms.ts";

export const PALETTE = ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599"];
const TRANSCRIPT_LIMIT = 300;
const AGENT_LOG = 20;
const STATE_WORDS: Partial<Record<AgentStatus["state"], string>> = {
  listening: "Listening", thinking: "Thinking about what was said", drawing: "Drawing", waiting: "Waiting for approval", interrupted: "Changing course",
};

/** A failure the routes turn into an HTTP status. */
export class RoomError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface RoomsOptions {
  coordinator?: Coordinator;
  now?: () => number;
  id?: (kind: "room" | "item") => string;
  /** Saves rooms so they survive a restart (#94); without it rooms live in memory only. */
  store?: RoomStore;
  saveDelayMs?: number;
}

export type Rooms = ReturnType<typeof createRooms>;

function defaultId(kind: "room" | "item"): string {
  if (kind === "item") return randomUUID();
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 5 }, () => abc[randomInt(abc.length)]).join("");
}

export function createRooms(opts: RoomsOptions = {}) {
  const now = opts.now ?? Date.now;
  const id = opts.id ?? defaultId;
  let coordinator = opts.coordinator;
  const rooms = new Map<string, RoomState>();
  const subs = new Map<string, Set<(s: RoomState) => void>>();
  const saver = opts.store && debouncedSaver(opts.store, opts.saveDelayMs);
  for (const r of opts.store?.loadAll() ?? []) rooms.set(r.id, restored(r, now()));

  function must(roomId: string): RoomState {
    const room = rooms.get(roomId);
    if (!room) throw new RoomError(404, "room not found");
    return room;
  }
  function member(room: RoomState, participantId: string): Participant {
    const p = room.participants.find((x) => x.id === participantId);
    if (!p) throw new RoomError(400, "unknown participant");
    return p;
  }
  function changed(room: RoomState): void {
    room.version++;
    for (const fn of subs.get(room.id) ?? []) fn(room);
    saver?.schedule(room);
  }

  function createRoom(title?: string): RoomState {
    let roomId = id("room");
    while (rooms.has(roomId)) roomId = id("room");
    const t = now();
    const agent = (aid: string, name: string, role: string): AgentStatus => ({ id: aid, name, role, state: "idle", updatedAt: t });
    const room: RoomState = {
      id: roomId, title: title?.trim() || "Hackathon room", hostId: null, approvalMode: "host", build: { status: "idle" },
      participants: [], transcript: [], notes: [], canvas: [], proposals: [],
      agents: [agent("scribe", "Scribe", "notes"), agent("sketcher", "Sketcher", "mockups"), agent("architect", "Architect", "architecture")],
      version: 0,
    };
    rooms.set(roomId, room);
    saver?.schedule(room);
    return room;
  }

  function join(roomId: string, name: string): Participant {
    const room = must(roomId);
    const p: Participant = {
      id: id("item"), name, color: PALETTE[room.participants.length % PALETTE.length], listening: false, muted: false, joinedAt: now(),
    };
    room.participants.push(p);
    if (!room.hostId) room.hostId = p.id;
    keys.set(p.id, randomBytes(18).toString("base64url"));
    changed(room);
    return p;
  }

  /** The secret this participant got at join (never in RoomState, which every browser sees). */
  const keys = new Map<string, string>();
  function keyOf(participantId: string): string | undefined { return keys.get(participantId); }
  function keyMatches(participantId: string, key: string | undefined): boolean {
    const want = keys.get(participantId);
    if (!want || !key) return false;
    const a = Buffer.from(want), b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function setListening(roomId: string, participantId: string, listening: boolean): void {
    const room = must(roomId);
    member(room, participantId).listening = listening;
    settle(room);
    changed(room);
  }

  /** Mutes or unmutes a voice; their past and future lines are ignored by the agents while muted. */
  function setMuted(roomId: string, participantId: string, targetId: string, muted: boolean): void {
    const room = must(roomId);
    member(room, participantId);
    if (participantId !== targetId && room.hostId !== participantId) throw new RoomError(403, "only the host can mute others");
    member(room, targetId).muted = muted;
    for (const u of room.transcript) if (u.speakerId === targetId) u.ignored = muted;
    changed(room);
  }

  function setApprovalMode(roomId: string, participantId: string, mode: ApprovalMode): void {
    const room = must(roomId);
    member(room, participantId);
    if (room.hostId !== participantId) throw new RoomError(403, "only the host can change settings");
    room.approvalMode = mode;
    settle(room);
    changed(room);
  }

  function decide(room: RoomState, p: Proposal): Proposal["status"] {
    const listeners = room.participants.filter((x) => x.listening);
    if (room.approvalMode === "host" || listeners.length === 0) {
      const v = room.hostId ? p.votes[room.hostId] : undefined;
      return v === "approve" ? "approved" : v === "reject" ? "rejected" : "pending";
    }
    if (listeners.some((x) => p.votes[x.id] === "reject")) return "rejected";
    return listeners.every((x) => p.votes[x.id] === "approve") ? "approved" : "pending";
  }

  /** Once its proposal is decided, a waiting agent goes back to listening. */
  function release(room: RoomState, p: Proposal): void {
    const a = room.agents.find((x) => x.id === p.agentId);
    if (!a || a.state !== "waiting") return;
    const verdict = p.status === "approved" ? "Approved" : "Rejected";
    Object.assign(a, { state: "listening", task: `${verdict}: ${p.title}`, updatedAt: now() });
  }

  /** Re-decides every pending proposal; approved ones land on the canvas and notes once. */
  function settle(room: RoomState): void {
    for (const p of room.proposals) {
      if (p.status !== "pending") continue;
      p.status = decide(room, p);
      if (p.status === "approved") {
        room.canvas.push(...p.elements);
        room.notes.push(...p.notes);
      }
      if (p.status !== "pending") release(room, p);
    }
  }

  function vote(roomId: string, proposalId: string, participantId: string, v: Vote): Proposal {
    const room = must(roomId);
    member(room, participantId);
    const p = room.proposals.find((x) => x.id === proposalId);
    if (!p) throw new RoomError(404, "proposal not found");
    if (p.status !== "pending") throw new RoomError(409, `proposal is ${p.status}`);
    p.votes[participantId] = v;
    settle(room);
    changed(room);
    return p;
  }

  /** Merges a patch into the room's build state and broadcasts it. */
  function setBuild(roomId: string, patch: Partial<BuildState>): void {
    const room = must(roomId);
    room.build = { ...room.build, ...patch };
    changed(room);
  }

  /** The public view of the room's connected accounts (server/accounts.ts keeps the secrets). */
  function setAccounts(roomId: string, accounts: RoomState["accounts"]): void {
    const room = must(roomId);
    room.accounts = accounts;
    changed(room);
  }

  /** Anyone in the room can edit, re-file, prioritise or remove a note. */
  function editNote(roomId: string, noteId: string, participantId: string, patch: { text?: string; kind?: Note["kind"]; priority?: Note["priority"]; remove?: boolean }): Note | null {
    const room = must(roomId);
    const who = member(room, participantId);
    const i = room.notes.findIndex((n) => n.id === noteId);
    if (i < 0) throw new RoomError(404, "note not found");
    if (patch.remove) { room.notes.splice(i, 1); changed(room); return null; }
    const n = room.notes[i];
    if (patch.text !== undefined) n.text = patch.text;
    if (patch.kind) n.kind = patch.kind;
    if (patch.priority) n.priority = patch.priority === "normal" ? undefined : patch.priority;
    n.editedBy = who.name;
    changed(room);
    return n;
  }

  function subscribe(roomId: string, fn: (s: RoomState) => void): () => void {
    let set = subs.get(roomId);
    if (!set) subs.set(roomId, (set = new Set()));
    set.add(fn);
    return () => { set.delete(fn); };
  }

  const ops: RoomOps = {
    get: (roomId) => rooms.get(roomId),
    addUtterance(roomId, speakerName, text, speakerId) {
      const room = must(roomId);
      const u: Utterance = {
        id: id("item"), speakerId: speakerId ?? "replay", speakerName, text, at: now(), directive: isDirective(text),
        ignored: room.participants.some((p) => p.id === speakerId && p.muted),
      };
      room.transcript.push(u);
      if (room.transcript.length > TRANSCRIPT_LIMIT) room.transcript.splice(0, room.transcript.length - TRANSCRIPT_LIMIT);
      changed(room);
      coordinator?.onUtterance(roomId, u);
      return u;
    },
    addNotes(roomId, notes: Note[]) {
      const room = must(roomId);
      room.notes.push(...notes);
      changed(room);
    },
    addProposal(roomId, np: NewProposal) {
      const room = must(roomId);
      for (const old of room.proposals) {
        if (old.agentId === np.agentId && old.status === "pending") old.status = "superseded";
      }
      const p: Proposal = { ...np, id: id("item"), status: "pending", votes: {}, createdAt: now() };
      room.proposals.push(p);
      const agent = room.agents.find((a) => a.id === np.agentId);
      if (agent) agent.log = [...agent.log ?? [], { at: now(), text: `Drew "${np.title}": waiting for approval` }].slice(-AGENT_LOG);
      changed(room);
      return p;
    },
    setAgent(roomId, status) {
      const room = must(roomId);
      const i = room.agents.findIndex((a) => a.id === status.id);
      const prev = i >= 0 ? room.agents[i] : undefined;
      // Keep a short plain-words log of what it did: one line per new task or state.
      const line = status.task ?? STATE_WORDS[status.state];
      const log = [...prev?.log ?? []];
      if (line && (prev?.task !== status.task || prev?.state !== status.state) && log.at(-1)?.text !== line) log.push({ at: now(), text: line });
      const next = { ...status, log: log.slice(-AGENT_LOG) };
      if (i >= 0) room.agents[i] = next;
      else room.agents.push(next);
      changed(room);
    },
  };

  return {
    ...ops,
    createRoom, join, keyOf, keyMatches, setListening, setMuted, setApprovalMode, vote, subscribe, setBuild, setAccounts, editNote,
    setCoordinator(c: Coordinator | undefined) { coordinator = c; },
    getCoordinator: () => coordinator,
    /** Room ids (loaded and new), e.g. to recompute each room's accounts view after a restart. */
    ids: () => [...rooms.keys()],
    /** Writes pending saves now; call on shutdown. */
    flush: () => saver?.flush(),
  };
}
