// Landing-page waitlist (#122, docs/privacy.md): POST /api/waitlist { email, note? } -> 204. Emails never go to logs.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface WaitlistEntry { email: string; note?: string; at: number }
export interface WaitlistOptions {
  /** e.g. data/waitlist.json; rewritten whole via a temp file and a rename, so a crash never leaves half of it. */
  file: string;
  /** OVERHEAR_ADMIN_TOKEN: DELETE /api/waitlist?email= needs it in the x-overhear-admin-token header. */
  adminToken?: string;
  /** OVERHEAR_TRUST_PROXY=1: take the client IP from x-forwarded-for (only behind a proxy that sets it). */
  trustProxy?: boolean;
  perHour?: number;
  now?: () => number;
}

const HOUR = 3_600_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digest = (s: string) => createHash("sha256").update(s).digest();

function send(res: ServerResponse, status: number, error?: string, headers: Record<string, string> = {}): void {
  if (!error) { res.writeHead(status, headers); return void res.end(); }
  res.writeHead(status, { ...headers, "content-type": "application/json" });
  res.end(JSON.stringify({ error }));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  req.setEncoding("utf8");
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 4096) return undefined; }
  try { const b = JSON.parse(raw) as unknown; return b && typeof b === "object" && !Array.isArray(b) ? b as Record<string, unknown> : undefined; } catch { return undefined; }
}

export function createWaitlist(o: WaitlistOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const now = o.now ?? Date.now, perHour = o.perHour ?? 5;
  const byEmail = new Map<string, WaitlistEntry>();
  try {
    const data = JSON.parse(readFileSync(o.file, "utf8")) as { entries?: unknown };
    for (const e of Array.isArray(data.entries) ? data.entries as WaitlistEntry[] : []) if (typeof e?.email === "string") byEmail.set(e.email, e);
  } catch (e) {
    // Kept aside, not overwritten by the next save, so it can be repaired by hand.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") { console.warn(`waitlist: couldn't read ${o.file}, moved it to ${o.file}.broken`); renameSync(o.file, `${o.file}.broken`); }
  }
  const hits = new Map<string, number[]>();

  function save(): void {
    mkdirSync(dirname(o.file), { recursive: true });
    const tmp = `${o.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ entries: [...byEmail.values()] }, null, 1));
    renameSync(tmp, o.file);
  }

  /** In memory only: the last hour's sign-up times per IP. */
  function allow(ip: string): boolean {
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.every((x) => t - x >= HOUR)) hits.delete(k);
    const recent = (hits.get(ip) ?? []).filter((x) => t - x < HOUR);
    hits.set(ip, recent);
    if (recent.length >= perHour) return false;
    recent.push(t);
    return true;
  }

  return async function waitlist(req, res) {
    if (req.method === "DELETE") {
      if (!o.adminToken) return send(res, 501, "Removal by link is off on this server; see docs/privacy.md.");
      const got = req.headers["x-overhear-admin-token"];
      if (typeof got !== "string" || !timingSafeEqual(digest(got), digest(o.adminToken))) return send(res, 403, "Only this server's owner can remove people.");
      const email = new URL(req.url ?? "/", "http://x").searchParams.get("email")?.trim().toLowerCase() ?? "";
      if (byEmail.delete(email)) save();
      return send(res, 204);
    }
    if (req.method !== "POST") return send(res, 405, "Use POST.", { allow: "POST, DELETE" });
    const fwd = req.headers["x-forwarded-for"];
    const ip = (o.trustProxy && typeof fwd === "string" ? fwd.split(",")[0].trim() : "") || req.socket?.remoteAddress || "?";
    if (!allow(ip)) return send(res, 429, "Too many sign-ups from here. Try again in an hour.", { "retry-after": "3600" });
    const b = await readBody(req);
    if (!b) return send(res, 400, "Send your email as JSON, like {\"email\": \"you@example.com\"}.");
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL.test(email)) return send(res, 400, "That doesn't look like an email address.");
    if (b.note !== undefined && typeof b.note !== "string") return send(res, 400, "The note should be text.");
    const note = (b.note as string | undefined)?.trim();
    if (note && note.length > 280) return send(res, 400, "Keep the note to 280 characters.");
    // Already on the list: same answer, so the reply never tells anyone who has signed up.
    if (!byEmail.has(email)) { byEmail.set(email, { email, ...(note ? { note } : {}), at: now() }); save(); }
    send(res, 204);
  };
}
