// Email and password sign-in (docs/accounts-signin.md). One emailed link both creates an account and resets a password, so
// only the inbox's owner can ever set one, and every answer is the same whether or not the email has an account.
import { normEmail, type Users } from "./users.ts";
import type { Sessions } from "./session.ts";
import type { Limiter } from "./limiter.ts";
import { linkMail, type Mailer } from "./mail.ts";
import { decoyHash, hashPassword, isBreached, passwordProblem, verifyPassword, type TextFetch } from "./password.ts";
import { safeReturn } from "./oauth.ts";

export interface Out { status: number; body?: unknown; cookies?: string[] }
/** In the emailed token: the address, the account's session version when it was sent (-1: no account yet), where to go after. */
interface LinkToken { e: string; v: number; r: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR = 3_600_000, QUARTER = 900_000;
const err = (status: number, error: string): Out => ({ status, body: { error } });
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function createEmailFlow(o: { users: Users; sessions: Sessions; mailer: Mailer; limiter: Limiter; http?: TextFetch; logN?: number; log?: (l: string) => void }) {
  const log = o.log ?? console.warn, lim = o.limiter;
  const session = (uid: string) => o.sessions.issue(uid, o.users.version(uid));

  /** The token's email, if the link is still good: signed, not expired, and the account hasn't changed since it was sent. */
  function check(token: unknown): LinkToken | null {
    const t = o.sessions.readEmailToken<LinkToken>(token);
    if (!t || typeof t.e !== "string" || typeof t.v !== "number") return null;
    const u = o.users.byEmail(t.e);
    return (u ? o.users.version(u.id) : -1) === t.v ? t : null;
  }

  return {
    /** POST { email, returnTo? }: always 204, so no one can learn whether an email has an account. */
    async sendLink(b: Record<string, unknown>, ip: string, origin: string): Promise<Out> {
      const email = normEmail(str(b.email));
      if (email.length > 254 || !EMAIL.test(email)) return err(400, "That doesn't look like an email address.");
      if (lim.over(`ip:${ip}`, 10) || lim.over(`mail:${email}`, 3)) return err(429, "Too many emails asked for. Try again in an hour.");
      lim.add(`ip:${ip}`, HOUR); lim.add(`mail:${email}`, HOUR);
      const u = o.users.byEmail(email);
      const token = o.sessions.emailToken({ e: email, v: u ? o.users.version(u.id) : -1, r: safeReturn(b.returnTo) } satisfies LinkToken);
      try {
        await o.mailer(linkMail(email, `${origin}/account/password?token=${encodeURIComponent(token)}`, !!u));
      } catch (e) {
        log(`auth: couldn't send the sign-in email: ${(e as Error).message}`);
        return err(503, "We couldn't send the email just now. Try again in a minute.");
      }
      return { status: 204 };
    },

    /** GET ?token=: what the page behind the link shows. */
    peek(token: unknown): Out {
      const t = check(token);
      return t ? { status: 200, body: { email: t.e, newAccount: !o.users.byEmail(t.e), returnTo: safeReturn(t.r) } } : err(400, "This link has expired or was already used. Ask for a new one.");
    },

    /** POST { token, password, name? }: sets the password, verifies the email, ends every other session, signs this one in. */
    async setPassword(b: Record<string, unknown>, ip: string): Promise<Out> {
      if (lim.over(`set:${ip}`, 20)) return err(429, "Too many tries. Wait a few minutes.");
      lim.add(`set:${ip}`, QUARTER);
      const t = check(b.token);
      if (!t) return err(400, "This link has expired or was already used. Ask for a new one.");
      const pw = str(b.password), problem = passwordProblem(b.password, t.e);
      if (problem) return err(400, problem);
      if (await isBreached(pw, o.http ?? (fetch as unknown as TextFetch), log))
        return err(400, "That password has appeared in a data breach, so attackers try it first. Choose a different one.");
      const hash = await hashPassword(pw, o.logN);
      if (!check(b.token)) return err(400, "This link has expired or was already used. Ask for a new one."); // used meanwhile
      const u = o.users.setPassword(t.e, hash, str(b.name));
      lim.reset(`fail:${t.e}`);
      return { status: 204, cookies: [session(u.id)] };
    },

    /** POST { email, password }: one answer for an unknown email and a wrong password, in about the same time. */
    async login(b: Record<string, unknown>, ip: string): Promise<Out> {
      const email = normEmail(str(b.email)), pw = str(b.password);
      if (lim.over(`failip:${ip}`, 30) || lim.over(`fail:${email}`, 5))
        return err(429, "Too many tries. Wait 15 minutes, or use \"Forgot password\" to get a sign-in link.");
      const u = email && pw.length <= 1024 ? o.users.byEmail(email) : undefined;
      const hash = (u && o.users.secret(u.id)?.passwordHash) || await decoyHash(o.logN);
      if (!u || !(await verifyPassword(pw, hash))) {
        lim.add(`failip:${ip}`, QUARTER); lim.add(`fail:${email}`, QUARTER);
        return err(401, "That email and password don't match. Try again, or use \"Forgot password\".");
      }
      lim.reset(`fail:${email}`);
      return { status: 204, cookies: [session(u.id)] };
    },
  };
}
export type EmailFlow = ReturnType<typeof createEmailFlow>;
