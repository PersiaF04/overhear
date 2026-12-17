// Internal seams between the server modules. Room store (room.ts), routes (routes.ts),
// agent coordinator (agents/) and replay (replay/) depend only on these.
import type { AgentStatus, EngineMode, Note, Proposal, RoomState, Utterance } from "../src/shared/contract.ts";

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

/** Runs one model call and returns its raw text. Real: `claude -p` or the Anthropic API (agents/runApi.ts). Tests: a fake. */
export interface RunInput {
  system: string; prompt: string; timeoutMs: number;
  /** When given, the text is streamed: called with everything written so far. */
  onText?: (soFar: string) => void;
  /** Aborting stops the call; it rejects with "aborted". */
  signal?: AbortSignal;
  /** The room this call works for, so it can use that room's own AI account (#52). */
  roomId?: string;
  /** The room's own Anthropic key (#52), used instead of the server's. Never logged. */
  apiKey?: string;
  /** "agent" for short listening-agent turns (the API runner picks a faster model); "edit" for a change to a built app
   * (a build in full mode, a cheaper model in lean, #231). "build", "recap" and "repo" only label the call's usage (#226). */
  purpose?: "agent" | "build" | "edit" | "recap" | "repo";
  /** #226: the agent this turn is for (set by the coordinator), so usage is split per agent. */
  agentId?: string;
  /** #224: the room's pipeline (engineFor), stamped by index.ts on every call made for a room; absent = no room. */
  engine?: EngineMode;
  /** #231: told the tokens the call used, once the API answers (the CLI path doesn't report them). */
  onUsage?: (usage: ModelUsage) => void;
}
/** What one API call used, cache reads and writes included, so lean and full can be compared (#226). */
export interface ModelUsage { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
export type RunModel = (input: RunInput) => Promise<string>;

/** Implemented by server/agents/coordinator.ts. */
export interface Coordinator {
  /** Called by room.ts for every new utterance (directive or not). */
  onUtterance(roomId: string, utterance: Utterance): void;
  /** Run every agent now on what has been said so far. Returns false when the nudge was dropped (a replay is playing). */
  nudge(roomId: string): boolean | void;
}
