// Per-room usage counters and cost caps (#120, docs/usage.md). Counters live in RoomState.usage, so they persist with the room.
import { TRIAL_LIMIT_MESSAGE, type RoomState, type RoomUsage } from "../src/shared/contract.ts";
import type { Coordinator, RunModel } from "./ports.ts";
import { RoomError } from "./room.ts";

export interface UsageDeps {
  get(roomId: string): RoomState | undefined;
  setUsage(roomId: string, usage: RoomUsage): void;
  /** True while the room runs on its own Anthropic key (#52): its caps may go higher. */
  ownKey(roomId: string): boolean;
  env?: Record<string, string | undefined>;
  /** #236: the free-trial caps that apply to the room now, if any (server/trial.ts trialFor). */
  trial?: (roomId: string) => RoomUsage["trial"];
}

export const whole = (v: string | undefined, fallback: number) => { const n = Math.floor(Number(v)); return n >= 1 ? n : fallback; };

export function createUsage({ get, setUsage, ownKey, env = process.env, trial = () => undefined }: UsageDeps) {
  const max = { runs: whole(env.OVERHEAR_MAX_RUNS_PER_ROOM, 300), builds: whole(env.OVERHEAR_MAX_BUILDS_PER_ROOM, 20) };
  const times = whole(env.OVERHEAR_OWN_KEY_MULTIPLIER, 10);
  /** What the host lowered the caps to. In memory: a restart puts the server's caps back. */
  const lowered = new Map<string, { runs?: number; builds?: number }>();

  const maxFor = (roomId: string) => ownKey(roomId) ? { runs: max.runs * times, builds: max.builds * times } : max;
  type Counter = "runs" | "builds" | "changes" | "inputChars" | "outputChars" | "listenedSeconds";
  function view(roomId: string, add: Partial<Record<Counter, number>> = {}): RoomUsage {
    const u = get(roomId)?.usage; const top = maxFor(roomId); const low = lowered.get(roomId) ?? {};
    const limits = { runs: Math.min(top.runs, low.runs ?? Infinity), builds: Math.min(top.builds, low.builds ?? Infinity) };
    const n = (k: Counter) => (u?.[k] ?? 0) + (add[k] ?? 0);
    const c = { runs: n("runs"), builds: n("builds"), changes: n("changes"), inputChars: n("inputChars"), outputChars: n("outputChars"), listenedSeconds: n("listenedSeconds") };
    const t = trial(roomId);
    const capped = c.runs >= limits.runs ? "runs" : c.builds >= limits.builds ? "builds" : t && c.listenedSeconds >= t.listenSeconds ? "trial" : undefined;
    return { ...c, limits, ...(t ? { trial: t } : {}), ...(capped ? { capped } : {}) };
  }
  /** #236: TRIAL_LIMIT_MESSAGE as a 429 once this trial cap is used up (never for a room the caps don't apply to). */
  function checkTrial(roomId: string, what: "listenSeconds" | "builds" | "changes"): void {
    const u = view(roomId);
    const used = what === "listenSeconds" ? u.listenedSeconds ?? 0 : u[what];
    if (u.trial && used >= u.trial[what]) throw new RoomError(429, TRIAL_LIMIT_MESSAGE);
  }
  const bump = (roomId: string, add: Partial<Record<Counter, number>>) => { if (get(roomId)) setUsage(roomId, view(roomId, add)); };
  /** Either cap stops new work: agent turns and changes (docs/usage.md). */
  const capped = (roomId: string) => !!view(roomId).capped;
  /** A plain-words 429 when the room has hit a cap; `what` adds the builds cap to the runs cap. */
  function check(roomId: string, what: "runs" | "builds"): void {
    const u = view(roomId);
    const hit = u.runs >= u.limits.runs ? "runs" : what === "builds" && u.builds >= u.limits.builds ? "builds" : undefined;
    if (!hit) return;
    const used = hit === "runs" ? `${u.limits.runs} AI runs` : `${u.limits.builds} builds`;
    const next = u.limits[hit] < maxFor(roomId)[hit] ? " The host can raise the room's limit to keep going."
      : ownKey(roomId) ? "" : " The host can connect their own Anthropic key in Accounts to keep going.";
    throw new RoomError(429, `This room has used its ${used}.${next}`);
  }

  return {
    view,
    /** Re-publishes the room's usage, e.g. after its Anthropic key was connected or removed. */
    refresh(roomId: string): void { if (get(roomId)) setUsage(roomId, view(roomId)); },
    capped,
    checkTrial,
    /** #236: seconds while anyone in the room was listening (server/trial.ts runs the clock). */
    listened(roomId: string, seconds: number): void { bump(roomId, { listenedSeconds: seconds }); },
    /** Counts every model call for its room; refuses once the room is out of runs. Chars stand in for tokens. */
    wrap(run: RunModel): RunModel {
      return async (input) => {
        const id = input.roomId;
        if (!id || !get(id)) return run(input);
        check(id, "runs");
        const chars = input.system.length + input.prompt.length;
        bump(id, { runs: 1, inputChars: chars });
        let out: string;
        // A run refused before it reached the model (the server's daily cap) doesn't count against the room.
        try { out = await run(input); } catch (e) { if ((e as { unrun?: boolean })?.unrun) bump(id, { runs: -1, inputChars: -chars }); throw e; }
        bump(id, { outputChars: out.length });
        return out;
      };
    },
    /** Inside the queue, just before the call: a run admitted on the room's own key may not then go on the server's
     * (the key was removed while it waited) past the server's cap. Its own run is already counted, hence ">". */
    recheck(run: RunModel): RunModel {
      return (input) => {
        const u = input.roomId && get(input.roomId) ? view(input.roomId) : undefined;
        return u && u.runs > u.limits.runs ? Promise.reject(new RoomError(429, `This room has used its ${u.limits.runs} AI runs.`)) : run(input);
      };
    },
    /** Call where a build starts: throws the plain-words 429 when capped, else counts it. */
    startBuild(roomId: string): void { check(roomId, "builds"); checkTrial(roomId, "builds"); bump(roomId, { builds: 1 }); },
    /** Host only (the route checks): lowers the caps, never above the server max for this room. */
    setLimits(roomId: string, want: { runs?: number; builds?: number }): RoomUsage {
      const top = maxFor(roomId);
      for (const k of ["runs", "builds"] as const) {
        const n = want[k];
        if (n === undefined) continue;
        if (!Number.isInteger(n) || n < 1) throw new RoomError(400, `${k} must be a whole number of at least 1`);
        if (n > top[k]) throw new RoomError(400, `This server allows at most ${top[k]} ${k === "runs" ? "AI runs" : "builds"} per room${ownKey(roomId) ? "" : " (more with your own Anthropic key)"}.`);
      }
      const next = { ...lowered.get(roomId) };
      if (want.runs !== undefined) next.runs = want.runs;
      if (want.builds !== undefined) next.builds = want.builds;
      lowered.set(roomId, next);
      setUsage(roomId, view(roomId));
      return view(roomId);
    },
    /** Counts "Change something…" where a change starts applying: right away for the host, on "apply" otherwise. */
    guardSteer<S extends { change(r: string, p: string, t: string): unknown; decide(r: string, c: string, p: string, d: "apply" | "reject"): void }>(steer: S): S {
      return { ...steer,
        change: (r: string, p: string, t: string) => {
          check(r, "builds"); checkTrial(r, "changes");
          const c = steer.change(r, p, t) as { status?: string };
          if (c?.status === "queued") bump(r, { changes: 1 });
          return c;
        },
        decide: (r: string, c: string, p: string, d: "apply" | "reject") => {
          if (d === "apply") { check(r, "builds"); checkTrial(r, "changes"); }
          steer.decide(r, c, p, d);
          if (d === "apply") bump(r, { changes: 1 });
        },
      };
    },
    /** The agents stop quietly in a capped room (no "Model unavailable" in the strip). */
    guardAgents(inner: Coordinator): Coordinator {
      return {
        onUtterance: (roomId, u) => { if (!capped(roomId)) inner.onUtterance(roomId, u); },
        nudge: (roomId) => capped(roomId) ? true : inner.nudge(roomId),
      };
    },
  };
}
export type Usage = ReturnType<typeof createUsage>;

/** OVERHEAR_MAX_RUNS_PER_DAY (docs/hosting.md): model calls per UTC day on the server's own key, across all rooms.
 * Unset or empty: no daily cap. 0: no runs on the server's key at all. Anything else that isn't a whole number
 * stops the server at start, so a typo never turns the cap off. Rooms on their own key don't count. Resets on restart. */
export function createDailyCap(env: Record<string, string | undefined> = process.env, now = () => Date.now()) {
  const raw = env.OVERHEAR_MAX_RUNS_PER_DAY?.trim();
  const max = raw ? Number(raw) : Infinity;
  if (raw && !(Number.isInteger(max) && max >= 0)) throw new Error(`OVERHEAR_MAX_RUNS_PER_DAY must be a whole number of 0 or more, not "${raw}"`);
  let day = "", used = 0;
  return {
    /** At admission: the plain-words 429 if today's runs are used up, before anything is counted against a room. */
    check(): RoomError | undefined {
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) { day = today; used = 0; }
      if (used < max) return undefined;
      // unrun: nothing reached the model, so usage.wrap gives the room its run back.
      return Object.assign(new RoomError(429, `This server has used its ${max} AI runs for today. The host can connect their own Anthropic key in Accounts to keep going.`), { unrun: true });
    },
    /** At dispatch, next to the chosen key: counts one run, or refuses. */
    take(): RoomError | undefined { const over = this.check(); if (!over) used++; return over; },
  };
}
