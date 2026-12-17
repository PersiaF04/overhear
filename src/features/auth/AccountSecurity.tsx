import { useEffect, useState } from "react";
import type { AuthOptions, PasskeySummary, User } from "../../shared/contract.ts";
import { api } from "../../lib/api.ts";
import { addPasskey, canUsePasskeys, cancelled } from "./passkey.ts";

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const link = "rounded px-2 py-1 text-xs text-muted hover:bg-ground hover:text-ink disabled:opacity-50";

/** Signed in: passkeys (list, add, remove) and the password (set or change it by an emailed link). */
export function AccountSecurity({ user, options }: { user: User; options: AuthOptions }) {
  const passkeys = options.passkeys && canUsePasskeys();
  const [keys, setKeys] = useState<PasskeySummary[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (passkeys) void api.myPasskeys().then((r) => setKeys(r.passkeys)).catch(() => setKeys([])); }, [passkeys]);
  if (!passkeys && !(options.email && user.email)) return null;

  async function run(fn: () => Promise<void>) {
    setBusy(true); setNote(null);
    try { await fn(); } catch (e) { if (!cancelled(e)) setNote(e instanceof Error ? e.message : "That didn't work."); } finally { setBusy(false); }
  }

  return (
    <div className="mt-1 border-t border-line pt-1">
      <p className="px-2 pt-1 text-xs font-medium uppercase tracking-wide text-muted">Sign-in</p>
      {passkeys && (
        <ul>
          {(keys ?? []).map((k) => (
            <li key={k.id} className="flex items-center gap-2 px-2 py-1">
              <span className="min-w-0 flex-1 truncate">{k.name}</span>
              <span className="text-xs text-muted">{k.lastUsedAt ? `used ${day(k.lastUsedAt)}` : `added ${day(k.createdAt)}`}</span>
              <button className={link} disabled={busy} aria-label={`Remove passkey ${k.name}`}
                onClick={() => void run(async () => { await api.removePasskey(k.id); setKeys((ks) => ks!.filter((x) => x.id !== k.id)); })}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1 px-1">
        {passkeys && (
          <button className={link} disabled={busy} onClick={() => void run(async () => { const k = await addPasskey(); setKeys((ks) => [...ks ?? [], k]); setNote("Passkey added. Next time, sign in with it."); })}>
            Add a passkey
          </button>
        )}
        {options.email && user.email && (
          <button className={link} disabled={busy} onClick={() => void run(async () => { await api.emailLink(user.email!, location.pathname); setNote(`We emailed ${user.email} a link to ${user.hasPassword ? "change" : "set"} your password.`); })}>
            {user.hasPassword ? "Change password" : "Set a password"}
          </button>
        )}
      </div>
      {note && <p role="status" className="px-2 py-1 text-xs text-muted">{note}</p>}
    </div>
  );
}
