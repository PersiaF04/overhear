// Email and password sign-in over HTTP, with a captured mailer and a fake breach check (never Resend or HIBP).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { authFromEnv, createAuthRoutes } from "./routes.ts";
import type { Mail } from "./mail.ts";
import type { TextFetch } from "./password.ts";

type Body = { error?: string; email?: string; name?: string; hasPassword?: boolean; newAccount?: boolean };
const j = async (r: Response | Promise<Response>) => (await (await r).json()) as Body;
const PW = "tulip river window seven", BREACHED = "correct horse battery staple";
const breachList: TextFetch = async (url) => {
  const sha = createHash("sha1").update(BREACHED).digest("hex").toUpperCase();
  return { ok: true, status: 200, text: async () => (url.endsWith(sha.slice(0, 5)) ? `${sha.slice(5)}:9000\r\n` : "") };
};

async function serve(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "overhear-email-"));
  const inbox: Mail[] = [];
  const auth = authFromEnv({ OVERHEAR_SESSION_SECRET: "z".repeat(32) }, join(dir, "users.json"), undefined, { mailer: async (m) => void inbox.push(m), http: breachList, logN: 10 })!;
  const server = createServer(createAuthRoutes(auth, { ids: () => [], get: () => undefined }, "https://o.example")).listen(0);
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const go = (path: string, body?: object, cookie = "") => fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
  const cookieOf = (r: Response) => r.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  /** Asks for a link and returns the token from the email. */
  const link = async (email: string) => {
    assert.equal((await go("/api/auth/email", { email, returnTo: "/r/ABCDE" })).status, 204);
    return decodeURIComponent(/token=([^\s"]+)/.exec(inbox.at(-1)!.text)![1]);
  };
  return { go, auth, inbox, cookieOf, link };
}

test("sign up by link: rules, breach check, one use, then signed in with a password", async (t) => {
  const { go, inbox, cookieOf, link } = await serve(t);
  assert.deepEqual(await (await go("/api/auth/providers")).json(), { providers: [], email: true });
  const token = await link("Ana@Example.com ");
  assert.equal(inbox[0].to, "ana@example.com");
  assert.match(inbox[0].text, /^Use this link to create[\s\S]*https:\/\/o\.example\/account\/password\?token=/);
  assert.deepEqual(await (await go(`/api/auth/password?token=${encodeURIComponent(token)}`)).json(), { email: "ana@example.com", newAccount: true, returnTo: "/r/ABCDE" });
  assert.match((await j(go("/api/auth/password", { token, password: "short" }))).error!, /12/);
  assert.match((await j(go("/api/auth/password", { token, password: BREACHED }))).error!, /breach/);
  const done = await go("/api/auth/password", { token, password: PW, name: "Ana" });
  assert.equal(done.status, 204);
  const me = await j(go("/api/me", undefined, cookieOf(done)));
  assert.equal(me.name, "Ana"); assert.equal(me.email, "ana@example.com"); assert.equal(me.hasPassword, true);
  assert.equal((await go("/api/auth/password", { token, password: "another good password" })).status, 400, "a link works once");
  assert.equal((await go(`/api/auth/password?token=${encodeURIComponent(token)}`)).status, 400);
  assert.equal((await go("/api/auth/password", { token: token + "x", password: PW })).status, 400);
});

test("login: one answer for a wrong password and an unknown email; locks after 5 misses", async (t) => {
  const { go, cookieOf, link } = await serve(t);
  await go("/api/auth/password", { token: await link("ana@example.com"), password: PW });
  const wrong = await go("/api/auth/login", { email: "ana@example.com", password: "nope nope nope" });
  const nobody = await go("/api/auth/login", { email: "zed@example.com", password: PW });
  assert.equal(wrong.status, 401); assert.equal(nobody.status, 401);
  assert.deepEqual(await wrong.json(), await nobody.json());
  const ok = await go("/api/auth/login", { email: " ANA@example.com", password: PW });
  assert.equal(ok.status, 204);
  assert.equal((await go("/api/me", undefined, cookieOf(ok))).status, 200);
  for (let i = 0; i < 5; i++) await go("/api/auth/login", { email: "ana@example.com", password: "wrong wrong wrong" });
  assert.equal((await go("/api/auth/login", { email: "ana@example.com", password: PW })).status, 429, "right password, but locked for now");
});

test("a reset link for an existing account says so, and the new password signs out every other device", async (t) => {
  const { go, inbox, cookieOf, link } = await serve(t);
  const first = await go("/api/auth/password", { token: await link("ana@example.com"), password: PW });
  const laptop = cookieOf(first);
  const reset = await link("ana@example.com");
  assert.match(inbox.at(-1)!.subject, /sign-in link/);
  assert.equal((await j(go(`/api/auth/password?token=${encodeURIComponent(reset)}`))).newAccount, false);
  const phone = cookieOf(await go("/api/auth/password", { token: reset, password: "a brand new passphrase" }));
  assert.equal((await go("/api/me", undefined, laptop)).status, 401, "old session ended");
  assert.equal((await go("/api/me", undefined, phone)).status, 200);
  assert.equal((await go("/api/auth/login", { email: "ana@example.com", password: PW })).status, 401, "old password gone");
});

test("the email endpoint: same answer for any address, checks the address, limits, JSON only", async (t) => {
  const { go, inbox, link } = await serve(t);
  await go("/api/auth/password", { token: await link("ana@example.com"), password: PW });
  const known = await go("/api/auth/email", { email: "ana@example.com" }), unknown = await go("/api/auth/email", { email: "bo@example.com" });
  assert.equal(known.status, 204); assert.equal(unknown.status, 204);
  assert.equal((await go("/api/auth/email", { email: "not an email" })).status, 400);
  assert.equal((await go("/api/auth/email", { email: "bo@example.com" })).status, 204);
  assert.equal((await go("/api/auth/email", { email: "bo@example.com" })).status, 204);
  assert.equal((await go("/api/auth/email", { email: "bo@example.com" })).status, 429, "3 an hour per address");
  assert.equal(inbox.filter((m) => m.to === "bo@example.com").length, 3);
  const form = await fetch((await go("/api/auth/providers")).url.replace("/api/auth/providers", "/api/auth/login"), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a&password=b" });
  assert.equal(form.status, 415);
});

test("a mail failure is reported, and email sign-in is off without a mailer", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "overhear-email-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = authFromEnv({ OVERHEAR_SESSION_SECRET: "z".repeat(32) }, join(dir, "u.json"), undefined, { mailer: async () => { throw new Error("down"); }, logN: 10 })!;
  assert.equal((await auth.email!.sendLink({ email: "a@b.co" }, "1.2.3.4", "https://o")).status, 503);
  assert.equal(authFromEnv({ OVERHEAR_SESSION_SECRET: "z".repeat(32) }, join(dir, "u.json")), undefined);
});
