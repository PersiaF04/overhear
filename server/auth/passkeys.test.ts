// Passkeys over HTTP with a software authenticator: real P-256 signatures checked by @simplewebauthn/server.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { PasskeySummary } from "../../src/shared/contract.ts";
import { authFromEnv, createAuthRoutes } from "./routes.ts";
import { softPasskey } from "./softPasskey.ts";

const SITE = "https://overhear.example";

async function serve(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "overhear-pk-"));
  const auth = authFromEnv({ OVERHEAR_SESSION_SECRET: "k".repeat(32), PUBLIC_URL: SITE }, join(dir, "users.json"), undefined, { mailer: async () => {}, logN: 10 })!;
  const server = createServer(createAuthRoutes(auth, { ids: () => [], get: () => undefined }, SITE)).listen(0);
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const go = (path: string, body?: object, cookie = "") => fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
  const cookies = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  const user = auth.users.setPassword("ana@example.com", "x", "Ana");
  const ana = auth.sessions.issue(user.id, auth.users.version(user.id)).split(";")[0];
  return { go, cookies, ana, auth, user };
}

/** Adds a passkey for the signed-in cookie; returns the reply. */
async function add(go: Awaited<ReturnType<typeof serve>>["go"], cookies: (r: Response) => string[], session: string, key: ReturnType<typeof softPasskey>, name?: string) {
  const o = await go("/api/me/passkeys/options", {}, session);
  const options = await o.json() as { challenge: string; rp: { id: string }; authenticatorSelection: { userVerification: string } };
  return { options, res: await go("/api/me/passkeys", { response: key.create(options), name }, [session, ...cookies(o)].join("; ")) };
}
async function login(go: Awaited<ReturnType<typeof serve>>["go"], cookies: (r: Response) => string[], key: ReturnType<typeof softPasskey>, origin?: string) {
  const o = await go("/api/auth/passkey/options", {});
  return go("/api/auth/passkey", { response: key.get(await o.json() as { challenge: string }, origin) }, cookies(o).join("; "));
}

test("add a passkey while signed in, then sign in with it alone", async (t) => {
  const { go, cookies, ana, user } = await serve(t);
  assert.deepEqual(await (await go("/api/auth/providers")).json(), { providers: [], email: true, passkeys: true });
  const key = softPasskey(SITE);
  const { options, res } = await add(go, cookies, ana, key, "My laptop");
  assert.equal(options.rp.id, "overhear.example");
  assert.equal(options.authenticatorSelection.userVerification, "required");
  assert.equal(res.status, 200);
  const pk = await res.json() as PasskeySummary;
  assert.equal(pk.name, "My laptop"); assert.equal(pk.id, key.id);
  const signedIn = await login(go, cookies, key);
  assert.equal(signedIn.status, 204);
  const me = await (await go("/api/me", undefined, cookies(signedIn).find((c) => c.startsWith("__Host-overhear_session"))!)).json() as { id: string };
  assert.equal(me.id, user.id);
  const list = await (await go("/api/me/passkeys", undefined, ana)).json() as { passkeys: PasskeySummary[] };
  assert.equal(list.passkeys.length, 1);
  assert.ok(list.passkeys[0].lastUsedAt);
  assert.ok(!("publicKey" in list.passkeys[0]), "never sends the key");
});

test("refused: unknown key, another site, no user verification, a replayed or missing challenge", async (t) => {
  const { go, cookies, ana } = await serve(t);
  const key = softPasskey(SITE);
  await add(go, cookies, ana, key);
  assert.equal((await login(go, cookies, softPasskey(SITE))).status, 401, "not on any account");
  assert.equal((await login(go, cookies, key, "https://evil.example")).status, 401, "phishing site");
  const lazy = softPasskey(SITE, { userVerified: false });
  assert.equal((await add(go, cookies, ana, lazy)).res.status, 400, "no fingerprint/PIN");
  const o = await go("/api/auth/passkey/options", {});
  const response = key.get(await o.json() as { challenge: string });
  assert.equal((await go("/api/auth/passkey", { response })).status, 401, "no challenge cookie");
  const ch = cookies(o).join("; ");
  assert.equal((await go("/api/auth/passkey", { response }, ch)).status, 204);
  assert.equal((await go("/api/auth/passkey", { response }, ch)).status, 401, "a challenge works once");
});

test("adding needs a session and that session's own challenge; a key can't be on two accounts; remove", async (t) => {
  const { go, cookies, ana, auth } = await serve(t);
  assert.equal((await go("/api/me/passkeys/options", {})).status, 401);
  const bo = auth.users.setPassword("bo@example.com", "x", "Bo");
  const boCookie = auth.sessions.issue(bo.id, auth.users.version(bo.id)).split(";")[0];
  const key = softPasskey(SITE);
  const o = await go("/api/me/passkeys/options", {}, ana);
  const stolen = await go("/api/me/passkeys", { response: key.create(await o.json() as { challenge: string }) }, [boCookie, ...cookies(o)].join("; "));
  assert.equal(stolen.status, 400, "Ana's challenge can't add to Bo");
  assert.equal((await add(go, cookies, ana, key)).res.status, 200);
  assert.equal((await add(go, cookies, boCookie, key)).res.status, 409);
  assert.equal((await go(`/api/me/passkeys/${key.id}/delete`, {}, boCookie)).status, 404, "not Bo's");
  assert.equal((await go(`/api/me/passkeys/${key.id}/delete`, {}, ana)).status, 204);
  assert.equal((await login(go, cookies, key)).status, 401);
});

test("off without PUBLIC_URL or with OVERHEAR_PASSKEYS=0", () => {
  const env = { OVERHEAR_SESSION_SECRET: "k".repeat(32) }, hooks = { mailer: async () => {} };
  assert.equal(authFromEnv(env, join(tmpdir(), "nope.json"), undefined, hooks)?.passkeys, undefined);
  assert.equal(authFromEnv({ ...env, PUBLIC_URL: SITE, OVERHEAR_PASSKEYS: "0" }, join(tmpdir(), "nope.json"), undefined, hooks)?.passkeys, undefined);
});
