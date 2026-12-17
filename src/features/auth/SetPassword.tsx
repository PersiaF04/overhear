import { useEffect, useState, type FormEvent } from "react";
import { PASSWORD_MIN } from "../../shared/contract.ts";
import { api } from "../../lib/api.ts";
import { navigate } from "../../lib/nav.ts";

/** /account/password?token=: the page behind the emailed link. Creates the account or sets a new password, then signs in. */
export function SetPassword() {
  // Read the token once and take it out of the address bar, so it isn't left in history or sent on as a referrer.
  const [token] = useState(() => new URLSearchParams(location.search).get("token") ?? "");
  const [info, setInfo] = useState<{ email: string; newAccount: boolean; returnTo: string } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (location.search) history.replaceState(null, "", location.pathname); }, []);
  useEffect(() => { void api.checkLink(token).then(setInfo).catch((e) => setBad(e instanceof Error ? e.message : "This link doesn't work.")); }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.setPassword(token, password, name || undefined); location.assign(info!.returnTo); } catch (e) { setErr(e instanceof Error ? e.message : "That didn't work."); setBusy(false); }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">{info?.newAccount ? "Create your account" : "Choose a new password"}</h1>
      {bad ? (
        <>
          <p role="alert">{bad}</p>
          <button className="self-start rounded border border-line px-3 py-2" onClick={() => navigate("/")}>Back to Overhear</button>
        </>
      ) : !info ? <p className="text-muted">Checking your link…</p> : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-muted">For <b className="text-ink">{info.email}</b></p>
          <input type="email" value={info.email} autoComplete="username" readOnly hidden />
          {info.newAccount && (
            <label className="flex flex-col gap-1 text-sm">Your name
              <input className="field" value={name} maxLength={80} autoComplete="name" onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-sm">Password
            <input className="field" type={show ? "text" : "password"} required minLength={PASSWORD_MIN} maxLength={128} autoComplete="new-password" autoFocus
              value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pw-hint" />
          </label>
          <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show password</label>
          <p id="pw-hint" className="text-xs text-muted">At least {PASSWORD_MIN} characters. A few unrelated words work well. Passwords found in data breaches are refused.</p>
          <button type="submit" disabled={busy} className="rounded bg-air px-3 py-2 font-medium text-white disabled:opacity-50">
            {info.newAccount ? "Create account" : "Save password"}
          </button>
          {err && <p role="alert" className="text-sm text-air">{err}</p>}
        </form>
      )}
    </main>
  );
}
