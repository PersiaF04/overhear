import { useState, type FormEvent } from "react";
import { API, type AuthOptions, type AuthProvider } from "../../shared/contract.ts";
import { api } from "../../lib/api.ts";
import { canUsePasskeys, cancelled, signInWithPasskey } from "./passkey.ts";

const PROVIDER_NAME: Record<AuthProvider, string> = { github: "GitHub", google: "Google" };
const btn = "block w-full rounded px-2 py-2 text-left font-medium hover:bg-ground disabled:opacity-50";

/** Signed out: every way in this server offers. One emailed link both creates an account and resets a password. */
export function SignInForm({ options, onSignedIn }: { options: AuthOptions; onSignedIn: () => void }) {
  const [mode, setMode] = useState<"password" | "link" | "sent">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const returnTo = location.pathname;

  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { if (!cancelled(e)) setErr(e instanceof Error ? e.message : "That didn't work. Try again."); } finally { setBusy(false); }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(mode === "password"
      ? async () => { await api.login(email, password); setPassword(""); onSignedIn(); }
      : async () => { await api.emailLink(email, returnTo); setMode("sent"); });
  };

  return (
    <div className="flex flex-col gap-1">
      {options.providers.map((p) => (
        <a key={p} href={`${API.authStart(p)}?returnTo=${encodeURIComponent(returnTo)}`} className={btn}>Continue with {PROVIDER_NAME[p]}</a>
      ))}
      {options.passkeys && canUsePasskeys() && (
        <button className={btn} disabled={busy} onClick={() => void run(async () => { await signInWithPasskey(); onSignedIn(); })}>Sign in with a passkey</button>
      )}
      {options.email && (
        <form aria-label="Sign in with email" onSubmit={submit} className={`flex flex-col gap-2 px-2 pb-1 ${options.providers.length || options.passkeys ? "mt-1 border-t border-line pt-3" : "pt-1"}`}>
          {mode === "sent" ? (
            <p role="status">Check <b>{email}</b> for a link from Overhear. It works once, for 30 minutes.</p>
          ) : (
            <>
              {mode === "link" && <p className="text-xs text-muted">We'll email you a link to create your account, or to choose a new password.</p>}
              <input className="field" type="email" required maxLength={254} placeholder="Email" aria-label="Email" autoComplete="email username"
                value={email} onChange={(e) => setEmail(e.target.value)} />
              {mode === "password" && (
                <input className="field" type="password" required maxLength={128} placeholder="Password" aria-label="Password" autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} />
              )}
              <button type="submit" disabled={busy} className="rounded bg-air px-3 py-2 font-medium text-white disabled:opacity-50">
                {mode === "password" ? "Sign in" : "Email me a link"}
              </button>
            </>
          )}
          <div className="flex justify-between text-xs">
            {mode === "password"
              ? <><button type="button" className="text-muted hover:text-ink" onClick={() => setMode("link")}>Forgot password?</button>
                <button type="button" className="text-muted hover:text-ink" onClick={() => setMode("link")}>Create an account</button></>
              : <button type="button" className="text-muted hover:text-ink" onClick={() => setMode("password")}>Back to sign in</button>}
          </div>
        </form>
      )}
      {err && <p role="alert" className="px-2 py-1 text-xs text-air">{err}</p>}
    </div>
  );
}
