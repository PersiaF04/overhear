// In-memory room store. Every mutation bumps version and notifies SSE subscribers.
import { createHash, randomUUID, randomInt, randomBytes, timingSafeEqual } from "node:crypto";
import { addressedTo } from "../src/shared/contract.ts";
import type { AgentStatus, ApprovalMode, BuildState, Note, Participant, Proposal, RoomState, Utterance, Vote } from "../src/shared/contract.ts";
import type { Coordinator, NewProposal, RoomOps } from "./ports.ts";
import { debouncedSaver, restored, type RoomStore } from "./persist/rooms.ts";
import { claim, owner, setMatching, silenced } from "./speakers.ts";
import { serverRetentionDays } from "./privacy.ts";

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
  /** #119: called just before a room is deleted, to remove what else it has (built apps, saved files).
   * If it throws, the room stays so the delete can be tried again. */
  beforeRemove?: (roomId: string) => void;
  /** #95: told after every change (team memory writes through from here). */
  onChange?: (room: RoomState) => void;
  /** #213: told (after the change is broadcast) when a proposal is approved, e.g. a build card starts the build. */
  onApproved?: (roomId: string, proposal: Proposal) => void;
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
  const goneSubs = new Map<string, Set<() => void>>();
  /** participantId -> SHA-256 of the key they got at join. Only the hash is kept and saved; the browser holds the key. */
  const hashes = new Map<string, Buffer>();
  const sha = (key: string) => createHash("sha256").update(key).digest();
  const hashesOf = (room: RoomState) => Object.fromEntries(room.participants.flatMap((p) => hashes.has(p.id) ? [[p.id, hashes.get(p.id)!.toString("hex")]] : []));
  const saver = opts.store && debouncedSaver(opts.store, hashesOf, opts.saveDelayMs);
  for (const { room: r, keyHashes } of opts.store?.loadAll() ?? []) {
    rooms.set(r.id, restored(r, now()));
    for (const [pid, hex] of Object.entries(keyHashes)) hashes.set(pid, Buffer.from(hex, "hex"));
    // A host whose key can't be checked any more could never act again: the next to join becomes host, as in a new room.
    if (r.hostId && !hashes.has(r.hostId)) r.hostId = null;
  }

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
  /** activity=false: a server-side refresh (accounts view), not something happening in the room, so retention (#119) doesn't restart. */
  function changed(room: RoomState, activity = true): void {
    room.version++;
    if (activity) room.lastActivityAt = now();
    for (const fn of subs.get(room.id) ?? []) fn(room);
    saver?.schedule(room);
    opts.onChange?.(room);
  }

  /** tier (#236): "trial" when started by someone not signed in (server/trial.ts); absent = today's behaviour. */
  function createRoom(title?: string, tier?: RoomState["tier"]): RoomState {
    let roomId = id("room");
    while (rooms.has(roomId)) roomId = id("room");
    const t = now();
    const agent = (aid: string, name: string, role: string): AgentStatus => ({ id: aid, name, role, state: "idle", updatedAt: t });
    const room: RoomState = {
      id: roomId, title: title?.trim() || "Hackathon room", hostId: null, approvalMode: "host", build: { status: "idle" },
      participants: [], transcript: [], notes: [], canvas: [], drawings: [], proposals: [],
      agents: [agent("scribe", "Scribe", "notes"), agent("sketcher", "Sketcher", "mockups"), agent("architect", "Architect", "architecture")],
      version: 0, retentionDays: serverRetentionDays(), lastActivityAt: t, ...tier && { tier },
    };
    rooms.set(roomId, room);
    saver?.schedule(room);
    return room;
  }

  /** user (#94): joined signed in. Links the participant and uses the user's derived key; joining again returns the same one. */
  function join(roomId: string, name: string, kind?: Participant["kind"], user?: { id: string; key: (participantId: string) => string }): Participant {
    const room = must(roomId);
    if (kind === "shared-mic-speaker") user = undefined; // a voice the shared mic heard is nobody's account
    const again = user && keyFor(roomId, user.id, user.key);
    if (again) return member(room, again.participantId);
    const p: Participant = {
      id: id("item"), name, color: PALETTE[room.participants.length % PALETTE.length], listening: false, muted: false, joinedAt: now(),
      ...kind && { kind }, ...user && { userId: user.id },
    };
    room.participants.push(p);
    if (!room.hostId) room.hostId = p.id;
    const key = user ? user.key(p.id) : randomBytes(18).toString("base64url");
    issued.set(p.id, key);
    hashes.set(p.id, sha(key));
    changed(room);
    return p;
  }

  /** #94: the signed-in user's participant in a room and their derived key, registered again in case it changed
   * (a new session secret, or lost key hashes): otherwise the key handed out could never act (Devin Review, #184). */
  function keyFor(roomId: string, userId: string, key: (participantId: string) => string): { participantId: string; key: string } | undefined {
    const room = rooms.get(roomId), p = room?.participants.find((x) => x.userId === userId);
    if (!room || !p) return undefined;
    const k = key(p.id);
    issued.set(p.id, k);
    if (!keyMatches(p.id, k)) { hashes.set(p.id, sha(k)); saver?.schedule(room); }
    return { participantId: p.id, key: k };
  }

  /** #236: a guest who signed in after joining becomes linked to the account, as if they had joined signed in. Their
   * key becomes the account's derived one (keyFor), so "Your rooms" opens this same person on any device. */
  function linkUser(roomId: string, participantId: string, user: { id: string; key: (participantId: string) => string }): { participantId: string; key: string } {
    const room = must(roomId), p = member(room, participantId);
    if (p.kind === "shared-mic-speaker") throw new RoomError(400, "a voice from the shared mic can't be signed in");
    if (p.userId && p.userId !== user.id) throw new RoomError(409, "this person is signed in to another account");
    if (!p.userId) {
      if (room.participants.some((x) => x.userId === user.id)) throw new RoomError(409, "your account is already in this room as someone else; open it from Your rooms");
      p.userId = user.id;
      changed(room, false);
    }
    return keyFor(roomId, user.id, user.key)!;
  }

  /** The secret this participant got at join (never in RoomState, which every browser sees). Memory only, for the join reply. */
  const issued = new Map<string, string>();
  function keyOf(participantId: string): string | undefined { return issued.get(participantId); }
  /** Compares hashes, so a key checks the same before and after a restart. */
  function keyMatches(participantId: string, key: string | undefined): boolean {
    const want = hashes.get(participantId);
    return !!want && !!key && timingSafeEqual(want, sha(key));
  }

  /** A person has a few devices; the oldest entry goes past this, so made-up ids can't grow memory (#189 review). */
  const MAX_DEVICES = 8;
  /** Stops one device only if it is listening: a stream closing for an id nobody reported changes nothing. */
  function dropDevice(roomId: string, participantId: string, deviceId: string): void {
    if (devices.get(`${roomId}/${participantId}`)?.has(deviceId)) setListening(roomId, participantId, false, deviceId);
  }
  /** #189: one signed-in person on two devices is one participant, so listening is tracked per device (memory only). */
  const devices = new Map<string, Set<string>>();
  /** With a deviceId, only that device starts or stops, and the person listens while any device does.
   * Without one (older clients), the flag is set outright, as before #189. */
  function setListening(roomId: string, participantId: string, listening: boolean, deviceId?: string): void {
    const room = must(roomId);
    const p = member(room, participantId);
    const key = `${roomId}/${participantId}`;
    const set = devices.get(key) ?? new Set<string>();
    if (deviceId === undefined) set.clear();
    else if (listening) { set.delete(deviceId); set.add(deviceId); if (set.size > MAX_DEVICES) set.delete(set.values().next().value!); }
    else set.delete(deviceId);
    if (set.size) devices.set(key, set); else devices.delete(key);
    p.listening = deviceId === undefined ? listening : set.size > 0;
    settle(room);
    changed(room);
  }

  /** Mutes or unmutes a voice; their past and future lines are ignored by the agents while muted. */
  function setMuted(roomId: string, participantId: string, targetId: string, muted: boolean): void {
    const room = must(roomId);
    member(room, participantId);
    if (participantId !== targetId && room.hostId !== participantId) throw new RoomError(403, "only the host can mute others");
    member(room, targetId).muted = muted;
    for (const u of room.transcript) if (u.speakerId === targetId || u.voiceId === targetId) u.ignored = silenced(room, u);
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

  /** #93: a revision is stale once its drawing no longer has the elements it was proposed against. */
  function overtaken(room: RoomState, p: Proposal): boolean {
    if (!p.revises) return false;
    const d = room.drawings?.find((x) => x.id === p.revises);
    return !d || (p.before ?? []).map((e) => e.id).join("\n") !== d.elementIds.join("\n");
  }

  /** Puts an approved proposal on the canvas: a new drawing, or a new version of the one it revises. */
  function land(room: RoomState, p: Proposal): void {
    for (const e of p.elements) e.id ??= id("item");
    const ids = p.elements.map((e) => e.id!);
    const drawings = (room.drawings ??= []);
    const d = p.revises ? drawings.find((x) => x.id === p.revises) : undefined;
    if (d) {
      const old = new Set(d.elementIds);
      const kept = room.canvas.filter((e) => !e.id || !old.has(e.id));
      room.canvas.splice(0, room.canvas.length, ...kept);
      Object.assign(d, { title: p.title, elementIds: ids, version: d.version + 1, proposalId: p.id, updatedAt: now() });
    } else if (ids.length) {
      drawings.push({ id: `d${drawings.length + 1}`, title: p.title, kind: p.kind, agentId: p.agentId, elementIds: ids, version: 1, proposalId: p.id, updatedAt: now() });
    }
    room.canvas.push(...p.elements);
    room.notes.push(...p.notes);
  }

  /** Rejects pending revisions that an approved one has overtaken. */
  function sweep(room: RoomState): void {
    for (const p of room.proposals) {
      if (p.status !== "pending" || !overtaken(room, p)) continue;
      Object.assign(p, { status: "rejected", summary: "Overtaken by a newer version" });
      release(room, p);
    }
  }

  /** Re-decides every pending proposal; approved ones land on the canvas and notes once. */
  function settle(room: RoomState): void {
    sweep(room); // also catches a revision proposed against a version that changed while the agent was drawing
    for (const p of room.proposals) {
      if (p.status !== "pending") continue;
      p.status = decide(room, p);
      if (p.status === "approved") { land(room, p); queueMicrotask(() => opts.onApproved?.(room.id, p)); }
      if (p.status !== "pending") release(room, p);
      if (p.status === "approved" && p.revises) sweep(room);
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
    // A published app is on disk already (persist/apps.ts); save its room now too, not after the debounce.
    if (patch.status === "live") saver?.now(room);
  }

  /** The public view of the room's connected accounts (server/accounts.ts keeps the secrets). */
  function setAccounts(roomId: string, accounts: RoomState["accounts"]): void {
    const room = must(roomId);
    room.accounts = accounts;
    changed(room, false); // index.ts refreshes every room's view at startup: that mustn't reset retention
  }

  /** #120: the room's usage counters and caps (server/usage.ts works them out). */
  function setUsage(roomId: string, usage: RoomState["usage"]): void {
    const room = must(roomId);
    room.usage = usage;
    changed(room);
  }

  /** #92: the existing repo the room works on (server/repo/reader.ts); undefined clears it. */
  function setRepo(roomId: string, repo: RoomState["repo"]): void {
    const room = must(roomId);
    if (repo) room.repo = repo; else delete room.repo;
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

  /** "That's me" on a shared-mic speaker, or with remove its undo (#104, server/speakers.ts). */
  function claimSpeaker(roomId: string, participantId: string, speakerId: string, remove = false, voiceConsent = false): Participant {
    const room = must(roomId);
    const speaker = room.participants.find((x) => x.id === speakerId);
    if (!speaker) throw new RoomError(404, "speaker not found");
    const p = claim(room, member(room, participantId), speaker, remove, voiceConsent, now());
    changed(room);
    return p;
  }

  /** #163: the host's voice matching switch (server/speakers.ts). */
  function setVoiceMatching(roomId: string, participantId: string, on: boolean): void {
    const room = must(roomId);
    setMatching(room, member(room, participantId), on);
    changed(room);
  }

  /** #121: remembers where a note was exported, so it is never exported twice. */
  function setNoteExport(roomId: string, noteId: string, exported: NonNullable<Note["exported"]>): void {
    const room = must(roomId), n = room.notes.find((x) => x.id === noteId);
    if (n) { n.exported = { ...n.exported, ...exported }; changed(room); }
  }

  /** onGone runs once if the room is deleted while subscribed (#119). */
  function subscribe(roomId: string, fn: (s: RoomState) => void, onGone?: () => void): () => void {
    let set = subs.get(roomId);
    if (!set) subs.set(roomId, (set = new Set()));
    set.add(fn);
    let gone = goneSubs.get(roomId);
    if (onGone) { if (!gone) goneSubs.set(roomId, (gone = new Set())); gone.add(onGone); }
    return () => { set.delete(fn); if (onGone) gone?.delete(onGone); };
  }

  /** #119: changes a room in place (privacy.ts), then broadcasts it. */
  function update<T>(roomId: string, fn: (room: RoomState) => T): T {
    const room = must(roomId);
    const out = fn(room);
    changed(room);
    return out;
  }

  /** #119: writes the room to disk now and throws if the disk refuses (it stays queued for the next try), so a wipe
   * that answered 204 can't come back after a crash. */
  function saveNow(roomId: string): void {
    const room = must(roomId);
    saver?.cancel(roomId);
    try { opts.store?.save(room, hashesOf(room)); } catch (e) { saver?.schedule(room); throw e; }
  }

  /** #119: deletes a room, its saved files and its join keys; open streams are told it is gone. */
  function removeRoom(roomId: string): void {
    const room = must(roomId);
    opts.beforeRemove?.(roomId);
    // Saved files go before memory: if the disk refuses, the room stays and the delete can be tried again.
    saver?.cancel(roomId);
    opts.store?.remove(roomId);
    rooms.delete(roomId);
    for (const p of room.participants) { issued.delete(p.id); hashes.delete(p.id); }
    const gone = [...goneSubs.get(roomId) ?? []];
    subs.delete(roomId);
    goneSubs.delete(roomId);
    for (const fn of gone) fn();
  }

  const ops: RoomOps = {
    get: (roomId) => rooms.get(roomId),
    addUtterance(roomId, speakerName, text, speakerId) {
      const room = must(roomId);
      const said = room.participants.find((p) => p.id === speakerId);
      const who = owner(room, said); // a claimed shared-mic voice speaks as the person who claimed it (#104)
      const u: Utterance = {
        id: id("item"), speakerId: who?.id ?? speakerId ?? "replay", speakerName: who?.name ?? speakerName, text, at: now(),
        directive: !!addressedTo(text) /* "Helper, …" or "Engineer, …" (#211) */, ignored: !!who?.muted || !!said?.muted, ...who !== said && { voiceId: said!.id },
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
      // #119: cite only lines still in the transcript (by id or text), so a wiped line can't come back on a card.
      const said = new Set(room.transcript.flatMap((u) => [u.id, u.text]));
      const p: Proposal = { ...np, basedOn: np.basedOn.filter((x) => said.has(x)), id: id("item"), status: "pending", votes: {}, createdAt: now() };
      room.proposals.push(p);
      sweep(room); // a revision of a drawing that changed while the agent was drawing never lands
      // Drawings and notes land as they are made, no vote; only a build card waits for a decision.
      if (np.kind !== "build" && p.status === "pending") {
        p.status = "approved";
        land(room, p);
        if (p.revises) sweep(room);
      }
      const agent = room.agents.find((a) => a.id === np.agentId);
      const line = np.kind === "build" ? `Proposed "${np.title}": waiting for a decision` : p.status === "approved" ? `Drew "${np.title}"` : `Dropped "${np.title}": the drawing changed meanwhile`;
      if (agent) agent.log = [...agent.log ?? [], { at: now(), text: line }].slice(-AGENT_LOG);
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
    update, removeRoom, saveNow, setVoiceMatching, list: () => [...rooms.values()],
    createRoom, join, linkUser, claimSpeaker, keyOf, keyFor, keyMatches, setListening, dropDevice, setMuted, setApprovalMode, vote, subscribe, setBuild, setAccounts, setUsage, setRepo, editNote, setNoteExport,
    setCoordinator(c: Coordinator | undefined) { coordinator = c; },
    getCoordinator: () => coordinator,
    /** Room ids (loaded and new), e.g. to recompute each room's accounts view after a restart. */
    ids: () => [...rooms.keys()],
    /** #94: an account was deleted: its people stay in their rooms as guests (keeping their keys). */
    unlinkUser(userId: string) {
      for (const room of rooms.values()) {
        const linked = room.participants.filter((p) => p.userId === userId);
        for (const p of linked) delete p.userId;
        if (linked.length) changed(room);
      }
    },
    /** Writes pending saves now; call on shutdown. */
    flush: () => saver?.flush(),
  };
}
