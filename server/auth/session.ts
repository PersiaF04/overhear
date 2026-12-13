// Signed cookies for sign-in (#94, docs/accounts-signin.md): HMAC-SHA256 under OVERHEAR_SESSION_SECRET, node crypto only.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "__Host-overhear_session";
export const OAUTH_COOKIE = "__Host-overhear_oauth";
const SESSION_DAYS = 30;

/** Each use signs under its own label, so an OAuth cookie can never pass as a session (or as a join key). */
type Purpose = "session" | "oauth" | "joinkey";
const mac = (secret: string, purpose: Purpose, data: string) => createHmac("sha256", secret).update(`${purpose}\n${data}`).digest();

/** base64url(JSON) + "." + base64url(HMAC). Carries an expiry; not encrypted, so never put a secret in it. */
export function sign(secret: string, purpose: Purpose, payload: object, ttlMs: number, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + ttlMs })).toString("base64url");
  return `${body}.${mac(secret, purpose, body).toString("base64url")}`;
}

/** The payload if the signature checks and it hasn't expired; null for anything changed, forged, expired or malformed. */
export function verify<T extends object>(secret: string, purpose: Purpose, token: string | undefined, now = Date.now()): T | null {
  const [body, sig, extra] = (token ?? "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = mac(secret, purpose, body), got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: unknown };
    return data && typeof data === "object" && typeof data.exp === "number" && data.exp > now ? data : null;
  } catch { return null; }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";").map((p) => p.trim())) {
    const i = part.indexOf("=");
    if (i > 0 && !Object.hasOwn(out, part.slice(0, i).trim())) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Always HttpOnly, Secure, SameSite=Lax, Path=/ (what the __Host- prefix needs). maxAge 0 deletes it. */
export const setCookie = (name: string, value: string, maxAgeSec: number) =>
  `${name}=${value}; Max-Age=${maxAgeSec}; Path=/; HttpOnly; Secure; SameSite=Lax`;

export function createSessions(secret: string, now: () => number = Date.now) {
  if (secret.length < 32) throw new Error("OVERHEAR_SESSION_SECRET must be at least 32 characters");
  const ttl = SESSION_DAYS * 86_400_000;
  return {
    /** Set-Cookie for a fresh 30-day session. */
    issue: (userId: string) => setCookie(SESSION_COOKIE, sign(secret, "session", { uid: userId }, ttl, now()), ttl / 1000),
    /** The signed-in user id from a Cookie header, or null. */
    userId(cookieHeader: string | undefined): string | null {
      const s = verify<{ uid?: unknown }>(secret, "session", parseCookies(cookieHeader)[SESSION_COOKIE], now());
      return typeof s?.uid === "string" ? s.uid : null;
    },
    clear: () => setCookie(SESSION_COOKIE, "", 0),
    /** Short-lived (10 min) state for one sign-in attempt; see oauth.ts. */
    oauthCookie: (data: object) => setCookie(OAUTH_COOKIE, sign(secret, "oauth", data, 600_000, now()), 600),
    oauthState: <T extends object>(cookieHeader: string | undefined) => verify<T>(secret, "oauth", parseCookies(cookieHeader)[OAUTH_COOKIE], now()),
    clearOauth: () => setCookie(OAUTH_COOKIE, "", 0),
    /** A signed-in person's join key: derived, so every device gets the same one and nothing new is stored. */
    joinKey: (roomId: string, participantId: string, userId: string) =>
      mac(secret, "joinkey", `${roomId}\n${participantId}\n${userId}`).subarray(0, 18).toString("base64url"),
  };
}
export type Sessions = ReturnType<typeof createSessions>;
