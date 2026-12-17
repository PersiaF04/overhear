// GitHub and Google sign-in (#94, docs/accounts-signin.md): authorization code + PKCE (S256) + state, node crypto and fetch only.
// The provider's access token is used once to read the profile and then dropped; nothing of it is stored.
import { createHash, randomBytes } from "node:crypto";
import type { AuthProvider } from "../../src/shared/contract.ts";
import type { Sessions } from "./session.ts";
import type { Profile, Users } from "./users.ts";

export interface Client { clientId: string; clientSecret: string }
export type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type Json = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" && v ? v : undefined);

const SPEC: Record<AuthProvider, { authorize: string; token: string; profile: string; scope: string; toProfile(j: Json): Omit<Profile, "provider"> | null }> = {
  github: {
    authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token",
    profile: "https://api.github.com/user", scope: "read:user",
    toProfile: (j) => typeof j.id === "number" || s(j.id) ? { subject: String(j.id), name: s(j.name) ?? s(j.login) ?? "", email: s(j.email), avatarUrl: s(j.avatar_url) } : null,
  },
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token",
    profile: "https://openidconnect.googleapis.com/v1/userinfo", scope: "openid email profile",
    toProfile: (j) => s(j.sub) ? { subject: s(j.sub)!, name: s(j.name) ?? "", email: j.email_verified === true ? s(j.email) : undefined, emailVerified: j.email_verified === true, avatarUrl: s(j.picture) } : null,
  },
};

/** The providers whose id and secret are both set in env. */
export function clientsFromEnv(env: Record<string, string | undefined>): Partial<Record<AuthProvider, Client>> {
  const out: Partial<Record<AuthProvider, Client>> = {};
  for (const p of ["github", "google"] as const) {
    const clientId = env[`OVERHEAR_${p.toUpperCase()}_CLIENT_ID`], clientSecret = env[`OVERHEAR_${p.toUpperCase()}_CLIENT_SECRET`];
    if (clientId && clientSecret) out[p] = { clientId, clientSecret };
  }
  return out;
}

/** Only a path on this site: "//evil.com" or "https://evil.com" become "/". */
export const safeReturn = (v: unknown) => typeof v === "string" && /^\/(?![/\\])[^\s]{0,500}$/.test(v) ? v : "/";
const failed = (to: string) => `${to}${to.includes("?") ? "&" : "?"}signin=failed`;
const b64sha = (v: string) => createHash("sha256").update(v).digest("base64url");

interface Attempt { provider: AuthProvider; state: string; verifier: string; returnTo: string }

export function createOAuth(opts: { clients: Partial<Record<AuthProvider, Client>>; sessions: Sessions; users: Users; fetch?: Fetch; log?: (l: string) => void }) {
  const http = opts.fetch ?? (fetch as unknown as Fetch), log = opts.log ?? console.warn;
  const redirectUri = (origin: string, p: AuthProvider) => `${origin}/api/auth/${p}/callback`;

  async function signIn(p: AuthProvider, c: Client, code: string, verifier: string, origin: string): Promise<string> {
    const signal = AbortSignal.timeout(10_000);
    const form = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: redirectUri(origin, p), code_verifier: verifier, grant_type: "authorization_code" });
    const tok = await http(SPEC[p].token, { method: "POST", signal, body: form.toString(), headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" } });
    const access = s(((await tok.json().catch(() => ({}))) as Json).access_token);
    if (!tok.ok || !access) throw new Error(`token exchange refused (${tok.status})`);
    const me = await http(SPEC[p].profile, { signal, headers: { authorization: `Bearer ${access}`, accept: "application/json", "user-agent": "overhear" } });
    const profile = me.ok ? SPEC[p].toProfile((await me.json().catch(() => ({}))) as Json) : null;
    if (!profile) throw new Error(`profile refused (${me.status})`);
    return opts.users.upsert({ provider: p, ...profile }).id;
  }

  return {
    providers: () => (Object.keys(opts.clients) as AuthProvider[]).sort(),
    /** -> where to send the browser, and the cookie that remembers this attempt. null = provider not configured. */
    start(p: AuthProvider, returnTo: unknown, origin: string): { location: string; cookie: string } | null {
      const c = opts.clients[p];
      if (!c) return null;
      const a: Attempt = { provider: p, state: randomBytes(18).toString("base64url"), verifier: randomBytes(32).toString("base64url"), returnTo: safeReturn(returnTo) };
      const q = new URLSearchParams({ response_type: "code", client_id: c.clientId, redirect_uri: redirectUri(origin, p), scope: SPEC[p].scope, state: a.state, code_challenge: b64sha(a.verifier), code_challenge_method: "S256" });
      return { location: `${SPEC[p].authorize}?${q}`, cookie: opts.sessions.oauthCookie(a) };
    },
    /** -> where to send the browser, and the cookies to set (session on success; the attempt cookie is always cleared). */
    async callback(p: AuthProvider, query: URLSearchParams, cookieHeader: string | undefined, origin: string): Promise<{ location: string; cookies: string[] }> {
      const a = opts.sessions.oauthState<Attempt>(cookieHeader), c = opts.clients[p];
      const to = safeReturn(a?.returnTo), cookies = [opts.sessions.clearOauth()];
      const code = query.get("code");
      if (!c || !a || a.provider !== p || !a.state || query.get("state") !== a.state || !code) return { location: failed(to), cookies };
      try {
        const uid = await signIn(p, c, code, a.verifier, origin);
        cookies.push(opts.sessions.issue(uid, opts.users.version(uid)));
        return { location: to, cookies };
      } catch (e) {
        log(`auth: ${p} sign-in failed: ${(e as Error).message}`);
        return { location: failed(to), cookies };
      }
    },
  };
}
export type OAuth = ReturnType<typeof createOAuth>;
