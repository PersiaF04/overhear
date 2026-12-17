// A fake OAuth provider (fake fetch): never calls the real GitHub or Google.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { clientsFromEnv, createOAuth, safeReturn, type Fetch } from "./oauth.ts";
import { createSessions } from "./session.ts";
import type { Profile, Users } from "./users.ts";

const ORIGIN = "https://overhear.test";
const cookieOf = (set: string) => set.split(";")[0];

function setup(replies: Record<string, { status?: number; body: unknown }> = {}) {
  const calls: { url: string; body?: string; auth?: string }[] = [];
  const fake: Fetch = async (url, init) => {
    calls.push({ url, body: init.body, auth: init.headers.authorization });
    const r = replies[url] ?? { status: 404, body: {} };
    return { ok: (r.status ?? 200) < 300, status: r.status ?? 200, json: async () => r.body };
  };
  const seen: Profile[] = [];
  const users: Users = { get: () => undefined, remove: () => false, upsert: (p) => (seen.push(p), { id: "u_1", name: p.name }),
    byEmail: () => undefined, secret: () => undefined, version: () => 0, setPassword: () => ({ id: "u_1", name: "" }),
    passkeys: () => [], byPasskey: () => undefined, savePasskey: () => false, removePasskey: () => false };
  const sessions = createSessions("k".repeat(32));
  const oauth = createOAuth({ clients: { github: { clientId: "gh-id", clientSecret: "gh-secret" } }, sessions, users, fetch: fake, log: () => {} });
  return { oauth, sessions, calls, seen };
}
const GH = { "https://github.com/login/oauth/access_token": { body: { access_token: "gho_x" } },
  "https://api.github.com/user": { body: { id: 7, login: "persia", name: null, avatar_url: "https://a/7.png" } } };

test("start: redirects to GitHub with state and an S256 challenge, remembering the attempt in a cookie", () => {
  const { oauth, sessions } = setup();
  const r = oauth.start("github", "/r/abcde", ORIGIN)!;
  const u = new URL(r.location);
  assert.equal(u.origin + u.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(u.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/github/callback`);
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  const a = sessions.oauthState<{ state: string; verifier: string; returnTo: string }>(cookieOf(r.cookie))!;
  assert.equal(u.searchParams.get("state"), a.state);
  assert.equal(u.searchParams.get("code_challenge"), createHash("sha256").update(a.verifier).digest("base64url"));
  assert.equal(a.returnTo, "/r/abcde");
  assert.equal(oauth.start("google", "/", ORIGIN), null);
});

test("callback: sends the PKCE verifier, reads the profile, signs in and goes back", async () => {
  const { oauth, sessions, calls, seen } = setup(GH);
  const r = oauth.start("github", "/r/abcde", ORIGIN)!;
  const a = sessions.oauthState<{ state: string; verifier: string }>(cookieOf(r.cookie))!;
  const out = await oauth.callback("github", new URLSearchParams({ code: "c1", state: a.state }), cookieOf(r.cookie), ORIGIN);
  assert.equal(out.location, "/r/abcde");
  const form = new URLSearchParams(calls[0].body);
  assert.equal(form.get("code_verifier"), a.verifier);
  assert.equal(form.get("code"), "c1");
  assert.equal(form.get("redirect_uri"), `${ORIGIN}/api/auth/github/callback`);
  assert.equal(calls[1].auth, "Bearer gho_x");
  assert.deepEqual(seen, [{ provider: "github", subject: "7", name: "persia", email: undefined, avatarUrl: "https://a/7.png" }]);
  assert.equal(sessions.userId(cookieOf(out.cookies[1])), "u_1");
  assert.ok(out.cookies[0].startsWith("__Host-overhear_oauth=;"));
});

test("callback: a state mismatch, missing cookie, other provider or missing code is refused without calling the provider", async () => {
  const { oauth, sessions, calls } = setup(GH);
  const r = oauth.start("github", "/r/x?y=1", ORIGIN)!;
  const { state } = sessions.oauthState<{ state: string }>(cookieOf(r.cookie))!;
  for (const [p, q, cookie] of [
    ["github", { code: "c", state: "forged" }, cookieOf(r.cookie)],
    ["github", { code: "c", state }, undefined],
    ["google", { code: "c", state }, cookieOf(r.cookie)],
    ["github", { state, error: "access_denied" }, cookieOf(r.cookie)],
  ] as const) {
    const out = await oauth.callback(p, new URLSearchParams(q), cookie, ORIGIN);
    assert.match(out.location, /signin=failed$/);
    assert.equal(out.cookies.length, 1);
  }
  assert.equal(calls.length, 0);
});

test("callback: a refused token exchange or profile means no session", async () => {
  for (const replies of [{ ...GH, "https://github.com/login/oauth/access_token": { body: { error: "bad_verification_code" } } },
    { ...GH, "https://api.github.com/user": { status: 401, body: {} } }]) {
    const { oauth, sessions } = setup(replies);
    const r = oauth.start("github", "/", ORIGIN)!;
    const { state } = sessions.oauthState<{ state: string }>(cookieOf(r.cookie))!;
    const out = await oauth.callback("github", new URLSearchParams({ code: "c", state }), cookieOf(r.cookie), ORIGIN);
    assert.deepEqual([out.location, out.cookies.length], ["/?signin=failed", 1]);
  }
});

test("env config and returnTo stay on this site", () => {
  assert.deepEqual(clientsFromEnv({ OVERHEAR_GOOGLE_CLIENT_ID: "g", OVERHEAR_GOOGLE_CLIENT_SECRET: "s", OVERHEAR_GITHUB_CLIENT_ID: "only-id" }),
    { google: { clientId: "g", clientSecret: "s" } });
  for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "", 5, "/a b"]) assert.equal(safeReturn(bad), "/");
  assert.equal(safeReturn("/r/abc?x=1"), "/r/abc?x=1");
});
