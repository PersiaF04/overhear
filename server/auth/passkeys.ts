// Passkeys (WebAuthn, docs/accounts-signin.md) with @simplewebauthn/server (MIT). A passkey replaces the password, so the
// device must verify the person (fingerprint, face, PIN). The challenge travels in a 5-minute signed cookie.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { PasskeySummary } from "../../src/shared/contract.ts";
import type { Sessions } from "./session.ts";
import type { StoredPasskey, Users } from "./users.ts";
import type { Out } from "./emailFlow.ts";

interface Ceremony { c: string; k: "login" | "add"; u?: string }
const err = (status: number, error: string, clear: string): Out => ({ status, body: { error }, cookies: [clear] });
const summary = ({ id, name, createdAt, lastUsedAt }: StoredPasskey): PasskeySummary => ({ id, name, createdAt, ...(lastUsedAt ? { lastUsedAt } : {}) });
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

/** publicUrl: the site's address (PUBLIC_URL); passkeys belong to its host name, so without one there are none. */
export function createPasskeys(o: { users: Users; sessions: Sessions; publicUrl: string; now?: () => number; log?: (l: string) => void }) {
  const url = new URL(o.publicUrl), rpID = url.hostname, origin = url.origin, now = o.now ?? Date.now, log = o.log ?? console.warn;
  // Synced passkeys always report counter 0, so the counter can't catch a replay: each challenge is used once instead.
  const used = new Map<string, number>();
  const state = (cookie: string | undefined, k: Ceremony["k"]) => {
    const s = o.sessions.webauthnState<Ceremony>(cookie), t = now();
    if (s?.k !== k || typeof s.c !== "string" || used.has(s.c)) return null;
    for (const [c, until] of used) if (until <= t) used.delete(c);
    used.set(s.c, t + 300_000);
    return s;
  };

  return {
    /** For startAuthentication(): no allowCredentials, so the browser offers this site's passkeys and no email is needed. */
    async loginOptions(): Promise<Out> {
      const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
      return { status: 200, body: options, cookies: [o.sessions.webauthnCookie({ c: options.challenge, k: "login" } satisfies Ceremony)] };
    },

    async login(b: Record<string, unknown>, cookie: string | undefined): Promise<Out> {
      const clear = o.sessions.clearWebauthn(), s = state(cookie, "login"), response = obj(b.response) as unknown as AuthenticationResponseJSON;
      const found = s && typeof response.id === "string" ? o.users.byPasskey(response.id) : undefined;
      if (!s || !found) return err(401, "That passkey isn't on any Overhear account. Sign in another way, then add it.", clear);
      try {
        const { passkey: p, userId } = found;
        const v = await verifyAuthenticationResponse({ response, expectedChallenge: s.c, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
          credential: { id: p.id, publicKey: Buffer.from(p.publicKey, "base64url"), counter: p.counter, transports: p.transports } });
        if (!v.verified) throw new Error("not verified");
        o.users.savePasskey(userId, { ...p, counter: v.authenticationInfo.newCounter, lastUsedAt: now() });
        return { status: 204, cookies: [clear, o.sessions.issue(userId, o.users.version(userId))] };
      } catch (e) {
        log(`auth: passkey sign-in refused: ${(e as Error).message}`);
        return err(401, "That passkey didn't check out. Try again.", clear);
      }
    },

    /** For startRegistration(), signed in. A discoverable credential, so it can sign in without typing an email. */
    async addOptions(uid: string): Promise<Out> {
      const u = o.users.get(uid)!;
      const options = await generateRegistrationOptions({
        rpName: "Overhear", rpID, userName: u.email ?? u.name, userDisplayName: u.name, userID: new TextEncoder().encode(uid), attestationType: "none",
        excludeCredentials: o.users.passkeys(uid).map((p) => ({ id: p.id, transports: p.transports })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      return { status: 200, body: options, cookies: [o.sessions.webauthnCookie({ c: options.challenge, k: "add", u: uid } satisfies Ceremony)] };
    },

    async add(uid: string, b: Record<string, unknown>, cookie: string | undefined): Promise<Out> {
      const clear = o.sessions.clearWebauthn(), s = state(cookie, "add");
      if (!s || s.u !== uid) return err(400, "That took too long. Try adding the passkey again.", clear);
      try {
        const v = await verifyRegistrationResponse({ response: obj(b.response) as unknown as RegistrationResponseJSON, expectedChallenge: s.c, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
        if (!v.verified) throw new Error("not verified");
        const { credential: c, passkeyProviderMetadata: meta } = v.registrationInfo;
        if (o.users.byPasskey(c.id)) return err(409, "That passkey is already on an account.", clear);
        const named = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 60) : Object.values(meta?.friendlyNames ?? {})[0]?.slice(0, 60);
        const p: StoredPasskey = { id: c.id, publicKey: Buffer.from(c.publicKey).toString("base64url"), counter: c.counter, transports: c.transports, name: named || "Passkey", createdAt: now() };
        if (!o.users.savePasskey(uid, p)) return err(400, "You have as many passkeys as an account can hold. Remove one first.", clear);
        return { status: 200, body: summary(p), cookies: [clear] };
      } catch (e) {
        log(`auth: adding a passkey failed: ${(e as Error).message}`);
        return err(400, "That passkey couldn't be added. Try again.", clear);
      }
    },

    list: (uid: string): Out => ({ status: 200, body: { passkeys: o.users.passkeys(uid).map(summary) } }),
    remove: (uid: string, id: string): Out => (o.users.removePasskey(uid, id) ? { status: 204 } : { status: 404, body: { error: "No such passkey on your account." } }),
  };
}
export type Passkeys = ReturnType<typeof createPasskeys>;
