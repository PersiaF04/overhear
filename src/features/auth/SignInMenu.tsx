import { useEffect, useRef, useState } from "react";
import type { AuthOptions, MyRoom, User } from "../../shared/contract.ts";
import { api, saveIdentity } from "../../lib/api.ts";
import { navigate } from "../../lib/nav.ts";
import { AccountSecurity } from "./AccountSecurity.tsx";
import { SignInForm } from "./SignInForm.tsx";

/** #94 (docs/accounts-signin.md): optional sign-in. Guests stay first-class — nothing
 * here is required. Nothing offered by the server = render nothing. */
export function SignInMenu() {
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [rooms, setRooms] = useState<MyRoom[] | null>(null);
  const [open, setOpen] = useState(false);
  const [failed] = useState(() => new URLSearchParams(location.search).get("signin") === "failed");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (failed) history.replaceState(null, "", location.pathname);
    void api.authProviders().then(setOptions).catch(() => setOptions({ providers: [] }));
    void api.me().then(setUser).catch(() => {});
  }, [failed]);
  // #236: the trial line's "Sign in" button opens this menu.
  useEffect(() => {
    const show = () => setOpen(true);
    addEventListener("overhear:open-signin", show);
    return () => removeEventListener("overhear:open-signin", show);
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => {
    if (open && user) void api.myRooms().then((r) => setRooms(r.rooms)).catch(() => setRooms([]));
  }, [open, user]);

  if (!options || !(options.providers.length || options.email || options.passkeys)) return null;
  // #236: tells the room, which links this guest to the account (TrialNotice).
  const signedIn = () => void api.me().then((u) => { setUser(u); setOpen(false); dispatchEvent(new Event("overhear:signed-in")); });

  async function openRoom(roomId: string) {
    try {
      const { participantId, key } = await api.myKey(roomId);
      saveIdentity(roomId, { participantId, name: user!.name, key });
      navigate(`/r/${roomId}`);
    } catch (e) { setErr(e instanceof Error ? e.message : "Couldn't open that room"); }
  }

  return (
    <div ref={box} className="relative shrink-0">
      {failed && <span role="alert" className="mr-2 text-sm text-air">Sign-in didn’t work. Try again.</span>}
      {user ? (
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true" aria-label={user.name}
          className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-sm hover:bg-ground">
          {user.avatarUrl
            ? <img src={user.avatarUrl} alt="" className="size-6 rounded-full" referrerPolicy="no-referrer" />
            : <span className="grid size-6 place-items-center rounded-full bg-air text-xs font-semibold text-white">{user.name.slice(0, 1).toUpperCase()}</span>}
          <span className="max-w-28 truncate font-medium max-[900px]:hidden">{user.name}</span>
        </button>
      ) : (
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true"
          className="rounded-md px-2 py-1 text-sm text-muted hover:bg-ground hover:text-ink">Sign in</button>
      )}
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-md border border-line bg-panel p-2 text-sm shadow-lg">
          {user ? (
            <>
              <p className="px-2 py-1 text-xs text-muted">Signed in{user.email ? ` as ${user.email}` : ` as ${user.name}`}</p>
              <p className="px-2 pt-1 text-xs font-medium uppercase tracking-wide text-muted">Your rooms</p>
              <ul className="max-h-48 overflow-y-auto">
                {(rooms ?? []).map((r) => (
                  <li key={r.roomId}>
                    <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-ground" onClick={() => void openRoom(r.roomId)}>
                      <span className="min-w-0 flex-1 truncate font-medium">{r.title || r.roomId}</span>
                      <span className="font-mono text-xs text-muted">{r.roomId}</span>
                      {r.host && <span className="text-xs text-muted">host</span>}
                    </button>
                  </li>
                ))}
                {rooms?.length === 0 && <li className="px-2 py-1.5 text-muted">No rooms yet — one you join will show here.</li>}
                {rooms === null && <li className="px-2 py-1.5 text-muted">Loading…</li>}
              </ul>
              <AccountSecurity user={user} options={options} />
              <div className="mt-1 flex items-center gap-1 border-t border-line pt-1">
                <button className="rounded px-2 py-1.5 text-muted hover:bg-ground hover:text-ink"
                  onClick={() => void api.logout().then(() => { setUser(null); setOpen(false); }).catch((e) => setErr(e.message))}>
                  Sign out
                </button>
                {confirmDelete ? (
                  <span className="ml-auto flex items-center gap-1 text-xs">
                    <button className="rounded bg-air px-2 py-1 text-white"
                      onClick={() => void api.deleteAccount().then(() => { setUser(null); setOpen(false); }).catch((e) => setErr(e.message))}>
                      Yes, delete
                    </button>
                    <button className="rounded border border-line px-2 py-1" onClick={() => setConfirmDelete(false)}>Keep</button>
                  </span>
                ) : (
                  <button className="ml-auto rounded px-2 py-1.5 text-xs text-muted hover:bg-ground hover:text-air"
                    onClick={() => setConfirmDelete(true)}>Delete my account</button>
                )}
              </div>
            </>
          ) : (
            <>
              <SignInForm options={options} onSignedIn={signedIn} />
              <p className="px-2 py-1 text-xs text-muted">Optional — guests join by link and miss nothing. Signing in keeps you the same person on every device.</p>
            </>
          )}
          {err && <p className="px-2 py-1 text-xs text-air">{err}</p>}
        </div>
      )}
    </div>
  );
}
