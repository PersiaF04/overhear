import { useState, type FormEvent } from "react";
import { api, joinRoom, lastName, loadIdentity } from "./lib/api.ts";
import { navigate } from "./lib/nav.ts";

export function Landing() {
  const [name, setName] = useState(lastName);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enter(roomId: string) {
    if (!loadIdentity(roomId)) await joinRoom(roomId, name.trim());
    navigate(`/r/${roomId}`);
  }
  async function run(fn: () => Promise<void>) {
    if (!name.trim()) return setError("Type your name first.");
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const start = (e: FormEvent) => { e.preventDefault(); run(async () => enter((await api.createRoom()).roomId)); };
  const join = (e: FormEvent) => { e.preventDefault(); run(() => enter(code.trim().toUpperCase())); };

  return (
    <main className="grid h-full place-items-center px-6">
      <div className="w-full max-w-md">
        <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
          <span className="size-3 rounded-full bg-air" aria-hidden />Overhear
        </h1>
        <p className="mt-3 text-xl text-muted">
          The hackathon helper that listens. Talk through your idea; agents take notes and draw it.
        </p>
        <form onSubmit={start} className="mt-10 flex flex-col gap-3">
          <label className="text-sm font-medium text-muted" htmlFor="name">Your name</label>
          <input id="name" className="field" value={name} maxLength={40} autoFocus
            onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam" />
          <button className="btn btn-air h-14 text-xl" disabled={busy}>Start a room</button>
        </form>
        <form onSubmit={join} className="mt-8 flex items-end gap-3 border-t border-line pt-6">
          <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-muted">Join with a code
            <input className="field font-mono text-xl tracking-[0.3em] uppercase" value={code} maxLength={5}
              onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, ""))} placeholder="ABCDE" />
          </label>
          <button className="btn h-12" disabled={busy || code.length !== 5}>Join</button>
        </form>
        {error && <p role="alert" className="mt-4 text-base text-air">{error}</p>}
      </div>
    </main>
  );
}
