// Signed-in people (#94, docs/accounts-signin.md): data/users.json. Never holds provider tokens: only who someone is,
// plus a scrypt hash for those who set a password.
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AuthProvider, PasskeySummary, User } from "../../src/shared/contract.ts";

/** What a provider tells us after sign-in; subject is the provider's own account id. emailVerified: the provider vouches for the email. */
export interface Profile { provider: AuthProvider; subject: string; name: string; email?: string; avatarUrl?: string; emailVerified?: boolean }
/** A WebAuthn credential: its id and COSE public key (base64url), signature counter and transports. */
export interface StoredPasskey extends PasskeySummary { publicKey: string; counter: number; transports?: string[] }
export const MAX_PASSKEYS = 20;
/** "email": an account made from an emailed link; its subject is the email. */
type Kind = AuthProvider | "email";
interface Stored extends User {
  provider: Kind; subject: string; createdAt: number;
  /** Other sign-ins linked to this account (same verified email). */
  identities?: { provider: Kind; subject: string }[];
  emailVerified?: boolean;
  passwordHash?: string;
  /** Session version: raised when the password changes, so every older session cookie stops working. */
  sv?: number;
  passkeys?: StoredPasskey[];
}

export interface Users {
  get(id: string): User | undefined;
  /** Finds the user for this provider account (refreshing name, email and avatar) or creates one. */
  upsert(p: Profile): User;
  /** true if there was such a user. */
  remove(id: string): boolean;
  /** The account whose email has been verified (by a provider or an emailed link), or undefined. */
  byEmail(email: string): User | undefined;
  /** For password sign-in: the hash (if any) and the session version. */
  secret(id: string): { passwordHash?: string; sv: number } | undefined;
  /** The current session version (0 for an account that never changed its password). */
  version(id: string): number;
  /** Sets the password on the account with this verified email (making one if there is none), and raises its session version. */
  setPassword(email: string, hash: string, name?: string): User;
  /** This account's passkeys, full (for the WebAuthn checks); summaries go out through the API. */
  passkeys(id: string): StoredPasskey[];
  /** The account a passkey belongs to, with the passkey. */
  byPasskey(credentialId: string): { userId: string; passkey: StoredPasskey } | undefined;
  /** Adds (or, same id, replaces) a passkey. false when the account is gone or already has MAX_PASSKEYS. */
  savePasskey(id: string, p: StoredPasskey): boolean;
  removePasskey(id: string, credentialId: string): boolean;
}

const pub = ({ id, name, email, avatarUrl, passwordHash }: Stored): User =>
  ({ id, name, ...(email ? { email } : {}), ...(avatarUrl ? { avatarUrl } : {}), ...(passwordHash ? { hasPassword: true } : {}) });
export const normEmail = (e: string) => e.trim().toLowerCase();
const owns = (u: Stored, provider: Kind, subject: string) =>
  (u.provider === provider && u.subject === subject) || !!u.identities?.some((i) => i.provider === provider && i.subject === subject);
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

  /** New name and avatar; the email only if the provider sends one, verified only while it is the same address or vouched for. */
  const refresh = (was: Stored, c: { name: string; email?: string; avatarUrl?: string }, vouched: boolean): Stored => {
    const email = c.email ?? was.email, same = !!email && !!was.email && normEmail(email) === normEmail(was.email);
    return { ...was, name: c.name, avatarUrl: c.avatarUrl, email, emailVerified: (vouched && !!c.email) || (same && !!was.emailVerified) || undefined };
  };
  const newId = () => `u_${randomBytes(12).toString("base64url")}`;
  const verified = (email: string) => { const e = normEmail(email); return [...byId.values()].find((u) => u.emailVerified && u.email && normEmail(u.email) === e); };

  return {
    get: (id) => { const u = byId.get(id); return u && pub(u); },
    upsert(p) {
      const clean = { name: p.name.trim().slice(0, 80) || "Someone", email: p.email?.slice(0, 200) || undefined, avatarUrl: /^https:\/\//.test(p.avatarUrl ?? "") ? p.avatarUrl!.slice(0, 500) : undefined };
      const all = [...byId.values()], mine = all.find((x) => owns(x, p.provider, p.subject));
      // Same verified email as an account made another way: the same person, so link this sign-in to it.
      const same = !mine && p.emailVerified && clean.email ? verified(clean.email) : undefined;
      const u: Stored = mine ? refresh(mine, clean, !!p.emailVerified)
        : same ? { ...same, avatarUrl: same.avatarUrl ?? clean.avatarUrl, identities: [...same.identities ?? [], { provider: p.provider, subject: p.subject }] }
        : { id: newId(), provider: p.provider, subject: p.subject, createdAt: now(), ...clean, ...(p.emailVerified && clean.email ? { emailVerified: true } : {}) };
      commit(() => byId.set(u.id, u));
      return pub(u);
    },
    byEmail: (email) => { const u = verified(email); return u && pub(u); },
    secret: (id) => { const u = byId.get(id); return u && { passwordHash: u.passwordHash, sv: u.sv ?? 0 }; },
    version: (id) => byId.get(id)?.sv ?? 0,
    setPassword(email, hash, name) {
      const e = normEmail(email), was = verified(e);
      const u: Stored = was ? { ...was, passwordHash: hash, sv: (was.sv ?? 0) + 1 }
        : { id: newId(), provider: "email", subject: e, createdAt: now(), name: name?.trim().slice(0, 80) || e.split("@")[0].slice(0, 80) || "Someone", email: e, emailVerified: true, passwordHash: hash, sv: 1 };
      commit(() => byId.set(u.id, u));
      return pub(u);
    },
    passkeys: (id) => byId.get(id)?.passkeys ?? [],
    byPasskey(cid) {
      for (const u of byId.values()) { const p = u.passkeys?.find((k) => k.id === cid); if (p) return { userId: u.id, passkey: p }; }
      return undefined;
    },
    savePasskey(id, p) {
      const u = byId.get(id), rest = (u?.passkeys ?? []).filter((k) => k.id !== p.id);
      if (!u || rest.length >= MAX_PASSKEYS) return false;
      commit(() => byId.set(id, { ...u, passkeys: [...rest, p] }));
      return true;
    },
    removePasskey(id, cid) {
      const u = byId.get(id);
      if (!u?.passkeys?.some((k) => k.id === cid)) return false;
      commit(() => byId.set(id, { ...u, passkeys: u.passkeys!.filter((k) => k.id !== cid) }));
      return true;
    },
    remove(id) {
      if (!byId.has(id)) return false;
      commit(() => byId.delete(id));
      return true;
    },
  };
}
