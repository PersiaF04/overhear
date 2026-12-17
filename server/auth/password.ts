// Passwords (docs/accounts-signin.md): scrypt hashes (OWASP parameters), NIST 800-63B rules, breached-password check.
// node crypto and fetch only. A hash string carries its own parameters, so they can be raised later without breaking old ones.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { PASSWORD_MAX, PASSWORD_MIN } from "../../src/shared/contract.ts";

/** fetch, narrowed to what the breach check uses (tests pass a fake). */
export type TextFetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
/** scrypt needs 128*N*r*p bytes; allow twice that. */
const mem = (logN: number, r: number, p: number) => 256 * 2 ** logN * r * p;

const scrypt = (pw: string, salt: Buffer, len: number, o: ScryptOptions) =>
  new Promise<Buffer>((ok, fail) => scryptCb(pw.normalize("NFKC"), salt, len, o, (e, k) => (e ? fail(e) : ok(k))));

/** OWASP Password Storage Cheat Sheet: N=2^15, r=8, p=3, as strong as its N=2^17/p=1 but 32 MiB instead of 128, so four
 *  sign-ins at once (node's thread pool) fit on a small server. Tests pass a cheaper logN. */
export async function hashPassword(pw: string, logN = 15): Promise<string> {
  const salt = randomBytes(16), key = await scrypt(pw, salt, 32, { N: 2 ** logN, r: 8, p: 3, maxmem: mem(logN, 8, 3) });
  return `scrypt$${logN}$8$3$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

/** false for a wrong password or a hash it can't read. Constant-time compare. */
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, logN, r, p, salt, key] = stored.split("$");
  const n = Number(logN), rr = Number(r), pp = Number(p);
  if (kind !== "scrypt" || !salt || !key || !(n >= 10 && n <= 20) || !(rr >= 1 && rr <= 32) || !(pp >= 1 && pp <= 4)) return false;
  const want = Buffer.from(key, "base64url");
  const got = await scrypt(pw, Buffer.from(salt, "base64url"), want.length, { N: 2 ** n, r: rr, p: pp, maxmem: mem(n, rr, pp) });
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A hash of a password no one has, to spend the same time on an unknown email as on a known one. */
let decoy: Promise<string> | undefined;
export const decoyHash = (logN = 15) => (decoy ??= hashPassword(randomBytes(18).toString("base64url"), logN));

/** What is wrong with this password in plain words, or null. Length only, plus the obvious: not your email. */
export function passwordProblem(pw: unknown, email = ""): string | null {
  if (typeof pw !== "string") return "Choose a password.";
  const len = [...pw].length;
  if (len < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters. A few unrelated words make a strong one.`;
  if (len > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  const local = email.split("@")[0].toLowerCase(), low = pw.toLowerCase();
  if (low === email.toLowerCase() || (local.length >= 4 && low.includes(local)) || /^(.)\1+$/.test(pw)) return "That password is too easy to guess. Pick another.";
  return null;
}

/** Have I Been Pwned's k-anonymity range API: only the first 5 hex characters of the SHA-1 leave this server.
 *  true = seen in a breach. If the service can't be reached it answers false (the check helps; it doesn't gate sign-up). */
export async function isBreached(pw: string, http: TextFetch, log: (l: string) => void = console.warn): Promise<boolean> {
  const sha = createHash("sha1").update(pw.normalize("NFKC")).digest("hex").toUpperCase();
  try {
    const res = await http(`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`, { headers: { "add-padding": "true", "user-agent": "overhear" }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const rest = sha.slice(5);
    return (await res.text()).split("\n").some((line) => { const [suffix, count] = line.trim().split(":"); return suffix === rest && Number(count) > 0; });
  } catch (e) {
    log(`auth: breached-password check skipped (${(e as Error).message})`);
    return false;
  }
}
