import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, scryptSync } from "node:crypto";
import { decoyHash, hashPassword, isBreached, passwordProblem, verifyPassword, type TextFetch } from "./password.ts";
import { createLimiter } from "./limiter.ts";
import { linkMail, mailerFromEnv, type PostFetch } from "./mail.ts";

test("hash and verify: right, wrong, salted, unreadable", async () => {
  const h = await hashPassword("correct horse battery", 10);
  assert.match(h, /^scrypt\$10\$8\$3\$[\w-]+\$[\w-]+$/);
  assert.equal(await verifyPassword("correct horse battery", h), true);
  assert.equal(await verifyPassword("correct horse batterY", h), false);
  assert.notEqual(await hashPassword("correct horse battery", 10), h, "a fresh salt each time");
  for (const bad of ["", "bcrypt$x", "scrypt$40$8$1$a$b", "scrypt$10$8$1$$"]) assert.equal(await verifyPassword("x", bad), false);
  assert.equal(await verifyPassword("anything", await decoyHash(10)), false);
});

test("the default is OWASP's N=2^15, r=8, p=3; an older N=2^17, p=1 hash still verifies", async () => {
  assert.match(await hashPassword("long enough pass"), /^scrypt\$15\$8\$3\$/);
  const salt = Buffer.alloc(16, 1), old = scryptSync("long enough pass", salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  assert.equal(await verifyPassword("long enough pass", `scrypt$17$8$1$${salt.toString("base64url")}$${old.toString("base64url")}`), true);
});

test("password rules: length, not the email, not one repeated character", () => {
  assert.match(passwordProblem("short")!, /at least 12/);
  assert.match(passwordProblem("x".repeat(129))!, /at most 128/);
  assert.match(passwordProblem(undefined)!, /Choose/);
  assert.match(passwordProblem("aaaaaaaaaaaaaa")!, /easy/);
  assert.match(passwordProblem("my-ana.lopez-pass", "ana.lopez@example.com")!, /easy/);
  assert.equal(passwordProblem("tulip river window seven", "ana@example.com"), null);
  assert.equal(passwordProblem("🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🐱"), null, "counts characters, not bytes");
});

test("breach check sends 5 characters, matches the suffix, ignores padding, fails open", async () => {
  const sha = createHash("sha1").update("password1234").digest("hex").toUpperCase();
  let asked = "";
  const fake = (body: string, ok = true): TextFetch => async (url) => { asked = url; return { ok, status: ok ? 200 : 503, text: async () => body }; };
  assert.equal(await isBreached("password1234", fake(`AAAA:3\r\n${sha.slice(5)}:52\r\n`)), true);
  assert.equal(asked, `https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`);
  assert.equal(await isBreached("password1234", fake(`${sha.slice(5)}:0`)), false, "padding rows have count 0");
  const logs: string[] = [];
  assert.equal(await isBreached("password1234", fake("", false), (l) => logs.push(l)), false);
  assert.equal(await isBreached("password1234", async () => { throw new Error("offline"); }, (l) => logs.push(l)), false);
  assert.equal(logs.length, 2);
});

test("limiter: counts per key, resets, windows expire, stays bounded", () => {
  let t = 0;
  const l = createLimiter(() => t, 3);
  l.add("a", 100); l.add("a", 100);
  assert.equal(l.over("a", 2), true);
  assert.equal(l.over("b", 1), false);
  l.reset("a");
  assert.equal(l.over("a", 1), false);
  l.add("a", 100); t = 100;
  assert.equal(l.over("a", 1), false, "window over");
  for (const k of ["c", "d", "e", "f"]) l.add(k, 1000);
  assert.equal(l.over("f", 1), true);
  assert.equal(l.over("c", 1), false, "oldest dropped when full");
});

test("mailer: Resend with key and from, console when asked, else off", async () => {
  const sent: { url: string; init: Parameters<PostFetch>[1] }[] = [];
  const ok: PostFetch = async (url, init) => { sent.push({ url, init }); return { ok: true, status: 200, text: async () => "" }; };
  const m = mailerFromEnv({ OVERHEAR_RESEND_API_KEY: "re_x", OVERHEAR_MAIL_FROM: "Overhear <a@b.c>" }, ok)!;
  await m(linkMail("ana@example.com", "https://o.example/account/password?token=t", false));
  assert.equal(sent[0].url, "https://api.resend.com/emails");
  assert.equal(sent[0].init.headers.authorization, "Bearer re_x");
  const body = JSON.parse(sent[0].init.body);
  assert.deepEqual(body.to, ["ana@example.com"]);
  assert.match(body.subject, /creating/);
  assert.match(body.html, /href="https:\/\/o.example\/account\/password\?token=t"/);
  const no: PostFetch = async () => ({ ok: false, status: 422, text: async () => "bad from" });
  await assert.rejects(mailerFromEnv({ OVERHEAR_RESEND_API_KEY: "k", OVERHEAR_MAIL_FROM: "f" }, no)!(linkMail("a@b.c", "l", true)), /422.*bad from/);
  assert.equal(mailerFromEnv({ OVERHEAR_RESEND_API_KEY: "k" }), undefined, "no from address");
  assert.equal(mailerFromEnv({}), undefined);
  const logs: string[] = [];
  await mailerFromEnv({ OVERHEAR_MAIL_CONSOLE: "1" }, ok, (l) => logs.push(l))!(linkMail("a@b.c", "LINK", true));
  assert.match(logs[0], /a@b\.c.*sign-in link[\s\S]*LINK/);
  assert.match(linkMail("a@b.c", `x"><script>`, true).html, /x&#34;&#62;&#60;script&#62;/);
});
