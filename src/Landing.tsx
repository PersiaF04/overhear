import { useState, type FormEvent } from "react";
import { api, joinRoom, lastName, loadIdentity } from "./lib/api.ts";
import { navigate } from "./lib/nav.ts";
import { SignInMenu } from "./features/auth/SignInMenu.tsx";

const STEPS = [
  "Say the idea — notes and decisions write themselves.",
  "Agents draw mockups live; the table approves or rejects.",
  "One tap builds a working app and puts it online.",
];

export function Landing() {
  const [name, setName] = useState(lastName);
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [listed, setListed] = useState(false);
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
  // #122: a fresh room playing the scripted demo — the visitor just watches, no mic needed.
  const demo = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { roomId } = await api.createRoom("Demo room");
      if (!loadIdentity(roomId)) await joinRoom(roomId, name.trim());
      void api.replay(roomId, "demo").catch(() => {});
      navigate(`/r/${roomId}`);
    });
  };

  return (
    <main className="relative grid h-full place-items-center overflow-y-auto px-6">
      <div className="absolute right-4 top-4 z-10"><SignInMenu /></div>
      <div className="w-full min-w-0 max-w-md py-10 motion-safe:animate-[enter_.45s_ease-out_both]">
        <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
          <span className="size-3 rounded-full bg-air" aria-hidden />Overhear
        </h1>
        <p className="mt-3 text-xl">The room that listens while you talk.</p>
        <ol className="mt-6 flex flex-col gap-2.5">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-baseline gap-3 text-muted">
              <span className="font-mono text-sm text-air" aria-hidden>{i + 1}.</span>{s}
            </li>
          ))}
        </ol>
        <p className="mt-6 text-sm text-muted">No install — a five-letter code joins everyone at the table.</p>

        <form onSubmit={start} className="mt-6 flex flex-col gap-3">
          <label className="text-sm font-medium text-muted" htmlFor="name">Your name</label>
          <input id="name" className="field" value={name} maxLength={40} autoFocus
            onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam" />
          <div className="flex gap-3">
            <button className="btn btn-air h-12 flex-1 text-base" disabled={busy}>Start a room</button>
            <button onClick={demo} className="btn h-12 flex-1 text-base" disabled={busy}>Try the demo</button>
          </div>
          <p className="text-xs text-muted">The demo watches a room run itself — no mic needed.</p>
        </form>

        <form onSubmit={join} className="mt-6 flex items-end gap-3 border-t border-line pt-6">
          <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-muted">Join with a code
            <input className="field font-mono text-xl tracking-[0.3em] uppercase" value={code} maxLength={5}
              onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, ""))} placeholder="ABCDE" />
          </label>
          <button className="btn h-12" disabled={busy || code.length !== 5}>Join</button>
        </form>

        <form className="mt-6 border-t border-line pt-6" onSubmit={(e) => {
          e.preventDefault(); setError(null);
          void api.waitlist(email.trim()).then(() => setListed(true)).catch((err) => setError((err as Error).message));
        }}>
          <label className="flex flex-col gap-2 text-sm font-medium text-muted">Hear when it opens
            <span className="flex gap-3">
              <input className="field h-12 flex-1" type="email" value={email} maxLength={254}
                onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required disabled={listed} />
              <button className="btn h-12" disabled={listed}>Tell me</button>
            </span>
          </label>
          <p className="mt-2 text-xs text-muted">{listed ? "You're on the list." : "Built at a hackathon — the launch list opens soon."}</p>
        </form>

        {error && <p role="alert" className="mt-4 text-base text-air">{error}</p>}
      </div>
    </main>
  );
}
