// Free-trial tier (#236, docs/usage.md "Free trial"): its caps, the listening clock and the marketing site's links.
// Trial rooms are tagged where they are created (routes.ts: no sign-in, no create token); usage.ts enforces the caps.
import type { RoomState, RoomUsage, SiteLinks } from "../src/shared/contract.ts";
import { whole, type Usage } from "./usage.ts";

export type TrialLimits = NonNullable<RoomUsage["trial"]>;

/** The trial caps, or undefined while OVERHEAR_TRIAL_LIMITS isn't "on" (the default: rooms are only tagged and counted). */
export function trialFromEnv(env: Record<string, string | undefined> = process.env): TrialLimits | undefined {
  if (env.OVERHEAR_TRIAL_LIMITS?.trim().toLowerCase() !== "on") return undefined;
  return { listenSeconds: whole(env.OVERHEAR_TRIAL_LISTEN_MINUTES, 30) * 60, builds: whole(env.OVERHEAR_TRIAL_BUILDS, 1), changes: whole(env.OVERHEAR_TRIAL_CHANGES, 3) };
}

/** The caps apply to a trial room until someone signed in joins it: "Sign up to keep going" then works in the same room. */
export const trialFor = (limits: TrialLimits | undefined, room: RoomState | undefined) =>
  limits && room?.tier === "trial" && !room.participants.some((p) => p.userId) ? limits : undefined;

/** GET /api/links: pricing and legal pages from OVERHEAR_SITE_URL and OVERHEAR_PRICING_URL (pricing defaults to the
 * site's /pricing). Only http(s) URLs; anything else leaves the link out. */
export function siteLinks(env: Record<string, string | undefined> = process.env): SiteLinks {
  const url = (v: string | undefined) => v?.trim() && /^https?:\/\/[^\s]+$/i.test(v.trim()) ? v.trim().replace(/\/+$/, "") : undefined;
  const site = url(env.OVERHEAR_SITE_URL);
  const pricing = url(env.OVERHEAR_PRICING_URL) ?? (site && `${site}/pricing`);
  return { ...site && { site, terms: `${site}/terms`, privacy: `${site}/privacy`, refund: `${site}/refund` }, ...pricing && { pricing } };
}

/** Listening time, not wall-clock: each tick adds the seconds since the last tick to every room where anyone
 * is listening. index.ts ticks every 15 s, so a room is counted to within a tick. Once a trial room's listening
 * time is used up, everyone there stops listening; everything the room made stays. */
export function listenClock(rooms: { list(): RoomState[]; setListening(roomId: string, participantId: string, on: boolean): void },
  usage: Pick<Usage, "listened" | "checkTrial">, now = Date.now) {
  let last = now();
  return function tick(): void {
    const t = now(), seconds = Math.round((t - last) / 1000);
    last = t;
    if (seconds <= 0) return;
    for (const room of rooms.list()) {
      const on = room.participants.filter((p) => p.listening);
      if (!on.length) continue;
      usage.listened(room.id, seconds);
      try { usage.checkTrial(room.id, "listenSeconds"); } catch { for (const p of on) rooms.setListening(room.id, p.id, false); }
    }
  };
}
