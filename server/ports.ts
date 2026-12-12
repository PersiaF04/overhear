// Internal seams between the server modules. Room store (room.ts), routes (routes.ts),
// agent coordinator (agents/) and replay (replay/) depend only on these.
import type { AgentStatus, Note, Proposal, RoomState, Utterance } from "../src/shared/contract.ts";

export type NewProposal = Omit<Proposal, "id" | "status" | "votes" | "createdAt">;

/** Implemented by server/room.ts. Every mutation bumps version and broadcasts state over SSE. */
export interface RoomOps {
  get(roomId: string): RoomState | undefined;
  /** Adds a line as if a participant (or the replay "speaker") said it, and tells the coordinator. */
  addUtterance(roomId: string, speakerName: string, text: string, speakerId?: string): Utterance;
  addNotes(roomId: string, notes: Note[]): void;
  /** Marks this agent's older pending proposals "superseded", then adds the new one as pending. */
  addProposal(roomId: string, proposal: NewProposal): Proposal;
  setAgent(roomId: string, status: AgentStatus): void;
}

/** Runs one model call and returns its raw text. Real: `claude -p`. Tests: a fake. */
export type RunModel = (input: { system: string; prompt: string; timeoutMs: number }) => Promise<string>;

/** Implemented by server/agents/coordinator.ts. */
export interface Coordinator {
  /** Called by room.ts for every new utterance (directive or not). */
  onUtterance(roomId: string, utterance: Utterance): void;
  /** Run every agent now on what has been said so far. */
  nudge(roomId: string): void;
}
