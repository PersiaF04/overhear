import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUsers } from "./users.ts";

function tmp(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "overhear-users-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "data", "users.json");
}

test("the same provider account is the same user, refreshed; another is a new user", (t) => {
  const users = createUsers(tmp(t));
  const a = users.upsert({ provider: "github", subject: "42", name: "Persia", avatarUrl: "https://a/x.png" });
  assert.match(a.id, /^u_/);
  assert.deepEqual(users.upsert({ provider: "github", subject: "42", name: "Persia F", email: "p@x.dev" }), { id: a.id, name: "Persia F", email: "p@x.dev" });
  assert.notEqual(users.upsert({ provider: "google", subject: "42", name: "Persia" }).id, a.id);
  assert.equal(users.get("nobody"), undefined);
});

test("saved to disk without tokens and read back after a restart; delete removes it", (t) => {
  const file = tmp(t);
  const a = createUsers(file, { now: () => 5 }).upsert({ provider: "google", subject: "s1", name: "Ana", email: "ana@x.dev" });
  const raw = readFileSync(file, "utf8");
  assert.ok(!/token/i.test(raw));
  assert.deepEqual(JSON.parse(raw).users[0], { id: a.id, provider: "google", subject: "s1", createdAt: 5, name: "Ana", email: "ana@x.dev" });
  const again = createUsers(file);
  assert.deepEqual(again.get(a.id), a);
  assert.equal(again.remove(a.id), true);
  assert.equal(again.remove(a.id), false);
  assert.equal(createUsers(file).get(a.id), undefined);
});

test("odd input: blank names, non-https avatars and a corrupt file are handled", (t) => {
  const file = tmp(t);
  const users = createUsers(file);
  const u = users.upsert({ provider: "github", subject: "1", name: "  ", avatarUrl: "javascript:alert(1)" });
  assert.deepEqual(u, { id: u.id, name: "Someone" });
  writeFileSync(file, "{not json");
  const lines: string[] = [];
  assert.equal(createUsers(file, { log: (l) => lines.push(l) }).get(u.id), undefined);
  assert.match(lines[0], /couldn't read/);
  assert.equal(readFileSync(`${file}.broken`, "utf8"), "{not json");
});

test("valid JSON of the wrong shape, or odd rows, is kept aside before the next save", (t) => {
  const file = tmp(t);
  const good = createUsers(file).upsert({ provider: "github", subject: "1", name: "Ana" });
  const odd = JSON.stringify({ users: [JSON.parse(readFileSync(file, "utf8")).users[0], { id: 5 }] });
  for (const text of ['{"users":{}}', "null", odd]) {
    writeFileSync(file, text);
    const users = createUsers(file, { log: () => {} });
    assert.equal(readFileSync(`${file}.broken`, "utf8"), text);
    assert.equal(users.get(good.id)?.name, text === odd ? "Ana" : undefined);
  }
});

test("a failed write changes nothing in memory, so delete can be retried", (t) => {
  const file = tmp(t);
  const users = createUsers(file);
  const a = users.upsert({ provider: "github", subject: "1", name: "Ana" });
  mkdirSync(`${file}.${process.pid}.tmp`); // the temp file can't be written: like a full disk
  assert.throws(() => users.remove(a.id));
  assert.throws(() => users.upsert({ provider: "github", subject: "2", name: "Bo" }));
  assert.throws(() => users.upsert({ provider: "github", subject: "1", name: "Renamed" }));
  assert.deepEqual(users.get(a.id), a);
  rmSync(`${file}.${process.pid}.tmp`, { recursive: true });
  assert.equal(users.remove(a.id), true);
});
