// Free-trial tier (#236, docs/usage.md "Free trial"): the listening clock and the marketing site's links.
// Trial rooms are tagged where they are created (routes.ts: no sign-in, no create token).
import type { RoomState, SiteLinks } from "../src/shared/contract.ts";
import type { Usage } from "./usage.ts";

/** GET /api/links: pricing and legal pages from OVERHEAR_SITE_URL and OVERHEAR_PRICING_URL (pricing defaults to the
 * site's /pricing). Only http(s) URLs; anything else leaves the link out. */
export function siteLinks(env: Record<string, string | undefined> = process.env): SiteLinks {
  const url = (v: string | undefined) => v?.trim() && /^https?:\/\/[^\s]+$/i.test(v.trim()) ? v.trim().replace(/\/+$/, "") : undefined;
  const site = url(env.OVERHEAR_SITE_URL);
  const pricing = url(env.OVERHEAR_PRICING_URL) ?? (site && `${site}/pricing`);
  return { ...site && { site, terms: `${site}/terms`, privacy: `${site}/privacy`, refund: `${site}/refund` }, ...pricing && { pricing } };
}

/** Listening time, not wall-clock: each tick adds the seconds since the last tick to every room where anyone
 * is listening. index.ts ticks every 15 s, so a room is counted to within a tick. */
export function listenClock(rooms: { list(): RoomState[] }, usage: Pick<Usage, "listened">, now = Date.now) {
  let last = now();
  return function tick(): void {
    const t = now(), seconds = Math.round((t - last) / 1000);
    last = t;
    if (seconds <= 0) return;
    for (const room of rooms.list()) if (room.participants.some((p) => p.listening)) usage.listened(room.id, seconds);
  };
}
