import { test } from "node:test";
import assert from "node:assert/strict";
import { createSessions, parseCookies, sign, verify } from "./session.ts";

const SECRET = "s".repeat(32);
const cookieOf = (setCookie: string) => setCookie.split(";")[0];

test("session cookie: HttpOnly, Secure, SameSite=Lax, Path=/, and reads back the user", () => {
  const s = createSessions(SECRET);
  const set = s.issue("u1");
  for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(set.includes(attr), attr);
  assert.ok(set.startsWith("__Host-overhear_session="));
  assert.equal(s.userId(`other=1; ${cookieOf(set)}`), "u1");
  assert.equal(s.userId(undefined), null);
  assert.ok(s.clear().includes("Max-Age=0"));
});

test("tampered, forged, wrongly-keyed or expired cookies count as signed out", () => {
  let t = 1000;
  const s = createSessions(SECRET, () => t);
  const value = cookieOf(s.issue("u1")).split("=")[1];
  const [body, sig] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ uid: "admin", exp: 1e15 })).toString("base64url");
  for (const bad of [`${forged}.${sig}`, `${body}.${sig}x`, `${body}`, `${body}.${sig}.x`, "garbage"]) {
    assert.equal(s.userId(`__Host-overhear_session=${bad}`), null, bad);
  }
  assert.equal(createSessions("t".repeat(32), () => t).userId(`__Host-overhear_session=${value}`), null);
  t += 31 * 86_400_000;
  assert.equal(s.userId(`__Host-overhear_session=${value}`), null);
});

test("purposes are separate: an OAuth cookie never passes as a session", () => {
  const token = sign(SECRET, "oauth", { uid: "u1" }, 60_000);
  assert.equal(verify<{ uid: string }>(SECRET, "oauth", token)?.uid, "u1");
  assert.equal(verify(SECRET, "session", token), null);
  const s = createSessions(SECRET);
  assert.equal(s.userId(`__Host-overhear_session=${token}`), null);
  const oauth = cookieOf(s.oauthCookie({ state: "abc" })).replace("__Host-overhear_oauth=", "");
  assert.equal(s.oauthState<{ state: string }>(`__Host-overhear_oauth=${oauth}`)?.state, "abc");
});

test("join keys are stable per room, person and user, and differ otherwise", () => {
  const s = createSessions(SECRET);
  const k = s.joinKey("r1", "p1", "u1");
  assert.equal(k, s.joinKey("r1", "p1", "u1"));
  assert.match(k, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(k, s.joinKey("r1", "p1", "u2"));
  assert.notEqual(k, s.joinKey("r2", "p1", "u1"));
  assert.notEqual(k, createSessions("t".repeat(32)).joinKey("r1", "p1", "u1"));
});

test("a short secret is refused, and cookie parsing tolerates junk", () => {
  assert.throws(() => createSessions("short"), /at least 32/);
  assert.deepEqual(parseCookies("a=1; b = 2;junk; =x"), { a: "1", b: "2" });
});
