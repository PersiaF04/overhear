// Signed-in people (#94, docs/accounts-signin.md): data/users.json. Never holds provider tokens: only who someone is.
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AuthProvider, User } from "../../src/shared/contract.ts";

/** What a provider tells us after sign-in; subject is the provider's own account id. */
export interface Profile { provider: AuthProvider; subject: string; name: string; email?: string; avatarUrl?: string }
interface Stored extends User { provider: AuthProvider; subject: string; createdAt: number }

export interface Users {
  get(id: string): User | undefined;
  /** Finds the user for this provider account (refreshing name, email and avatar) or creates one. */
  upsert(p: Profile): User;
  /** true if there was such a user. */
  remove(id: string): boolean;
}

const pub = ({ id, name, email, avatarUrl }: Stored): User => ({ id, name, ...(email ? { email } : {}), ...(avatarUrl ? { avatarUrl } : {}) });
const isStored = (u: unknown): u is Stored => !!u && typeof u === "object"
  && ["id", "name", "provider", "subject"].every((k) => typeof (u as Record<string, unknown>)[k] === "string");

/** file: e.g. data/users.json. Written whole on each change via a temp file and a rename, so a crash never leaves half of it. */
export function createUsers(file: string, opts: { now?: () => number; log?: (line: string) => void } = {}): Users {
  const now = opts.now ?? Date.now, log = opts.log ?? console.warn;
  const byId = new Map<string, Stored>();
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { users?: unknown } | null;
    if (!Array.isArray(data?.users)) throw new Error("no users list");
    for (const u of data.users) if (isStored(u)) byId.set(u.id, u);
    // Some rows didn't look like users: keep the whole original aside before a save drops them (Devin Review, #172).
    if (byId.size !== data.users.length) { log(`users: skipped ${data.users.length - byId.size} odd entries; the original is in ${file}.broken`); copyFileSync(file, `${file}.broken`); }
  } catch (e) {
    // Kept aside, not overwritten by the next save, so a person can repair it by hand.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") { log(`users: couldn't read ${file}, moved it to ${file}.broken (${(e as Error).message})`); renameSync(file, `${file}.broken`); }
  }

  function save(): void {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ users: [...byId.values()] }, null, 1));
    renameSync(tmp, file);
  }

  /** Memory changes only if the file does: a failed write (full disk) is undone and thrown, so a retry still works (Devin Review, #176). */
  function commit(change: () => void): void {
    const before = new Map(byId);
    change();
    try { save(); } catch (e) { byId.clear(); for (const [k, v] of before) byId.set(k, v); throw e; }
  }

  return {
    get: (id) => { const u = byId.get(id); return u && pub(u); },
    upsert(p) {
      const clean = { name: p.name.trim().slice(0, 80) || "Someone", email: p.email?.slice(0, 200) || undefined, avatarUrl: /^https:\/\//.test(p.avatarUrl ?? "") ? p.avatarUrl!.slice(0, 500) : undefined };
      const was = [...byId.values()].find((x) => x.provider === p.provider && x.subject === p.subject);
      const u: Stored = was ? { ...was, ...clean } : { id: `u_${randomBytes(12).toString("base64url")}`, provider: p.provider, subject: p.subject, createdAt: now(), ...clean };
      commit(() => byId.set(u.id, u));
      return pub(u);
    },
    remove(id) {
      if (!byId.has(id)) return false;
      commit(() => byId.delete(id));
      return true;
    },
  };
}
