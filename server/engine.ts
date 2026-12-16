// Lean mode (#223, docs/lean-mode.md): which pipeline a room runs. Every lean change branches on engineFor(room).
import type { EngineMode, RoomState } from "../src/shared/contract.ts";
import type { RunModel } from "./ports.ts";

export const isEngine = (v: unknown): v is EngineMode => v === "ai" || v === "lean";

/** OVERHEAR_ENGINE: the server's default for rooms that haven't chosen; anything but "lean" means "ai" (today's pipeline). */
export function serverEngine(env: NodeJS.ProcessEnv = process.env): EngineMode {
  return env.OVERHEAR_ENGINE === "lean" ? "lean" : "ai";
}

/** The room's own choice (set by its host), else the server's default. */
export function engineFor(room: Pick<RoomState, "engine"> | undefined, env: NodeJS.ProcessEnv = process.env): EngineMode {
  return isEngine(room?.engine) ? room.engine : serverEngine(env);
}

/** Stamps the room's engine on every model call made for a room, so usage can be split by mode (#226). */
export function withEngine(run: RunModel, get: (roomId: string) => Pick<RoomState, "engine"> | undefined): RunModel {
  return (input) => run(input.roomId ? { ...input, engine: engineFor(get(input.roomId)) } : input);
}
