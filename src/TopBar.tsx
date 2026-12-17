import { api, joinRoom, lastName } from "./lib/api.ts";
import { navigate } from "./lib/nav.ts";
import { useEffect, useRef, useState } from "react";
import type { PanelProps } from "./features/types.ts";
import { AccountsMenu } from "./features/accounts/AccountsMenu.tsx";
import { AgentsStrip } from "./features/agents/AgentsStrip.tsx";
import { DemoMenu } from "./features/demo/DemoMenu.tsx";
import { JoinQr } from "./features/share/JoinQr.tsx";
import { PrivacyMenu } from "./features/privacy/PrivacyMenu.tsx";
import { RecapView } from "./features/recap/RecapView.tsx";
import { SignInMenu } from "./features/auth/SignInMenu.tsx";

export function TopBar({ room, me }: PanelProps) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy() {
    const ok = await navigator.clipboard?.writeText(`${location.origin}/r/${room.id}`).then(() => true, () => false);
    setCopied(ok ? "Copied" : "Copy failed");
    setTimeout(() => setCopied(null), 1500);
  }
  return (
    <header className="col-span-3 flex items-center gap-4 border-b border-line bg-panel px-4 max-[900px]:gap-2 max-[900px]:overflow-x-auto">
      <a href="/" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
        <span className="size-2.5 rounded-full bg-air" aria-hidden /><span className="max-[900px]:sr-only">Overhear</span>
      </a>
      <button onClick={copy} title="Copy room link" className="flex items-center gap-2 rounded-md border border-line px-3 py-1 hover:bg-ground">
        <span className="font-mono text-xl font-semibold tracking-[0.2em] max-[900px]:text-base max-[900px]:tracking-[0.1em]">{room.id}</span>
        <span className="text-sm text-muted max-[900px]:hidden">{copied ?? "Copy link"}</span>
      </button>
      <JoinQr roomId={room.id} />
      <NewRoom me={me} />
      <div id="agents-slot" className="@container min-w-0 flex-1 max-[900px]:hidden"><AgentsStrip room={room} me={me} /></div>
      <AccountsMenu room={room} me={me} />
      <PrivacyMenu room={room} me={me} />
      <RecapView room={room} me={me} />
      <People room={room} me={me} />
      <SignInMenu />
      <div className="max-[900px]:hidden"><DemoMenu room={room} me={me} /></div>
    </header>
  );
}

/** Starts a fresh room and goes straight in under the same name. Guests get a trial room, as on the landing page. */
function NewRoom({ me }: Pick<PanelProps, "me">) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function start() {
    const name = (me && me.kind !== "shared-mic-speaker" ? me.name : lastName()).trim();
    if (!name) return navigate("/"); // nobody to join as yet: the landing page asks for a name
    setBusy(true); setErr(null);
    try {
      const { roomId } = await api.createRoom();
      await joinRoom(roomId, name);
      navigate(`/r/${roomId}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start a room");
      setBusy(false);
    }
  }
  return (
    <div className="relative shrink-0">
      <button onClick={() => void start()} disabled={busy} title="Start a new room"
        className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1 text-sm hover:bg-ground disabled:opacity-60">
        <span aria-hidden className="text-base leading-none">+</span>
        <span className="max-[900px]:sr-only">{busy ? "Starting…" : "New room"}</span>
      </button>
      {err && <p role="alert" className="absolute left-0 top-full z-50 mt-2 w-64 rounded-md border border-line bg-panel p-2 text-xs text-air shadow-lg">{err}</p>}
    </div>
  );
}

/** Everyone in the room behind one button, so the top bar stays calm however many people and agents join. */
function People({ room, me }: PanelProps) {
  const [open, setOpen] = useState(false);
  const [claimErr, setClaimErr] = useState<string | null>(null);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const people = room.participants;
  const live = people.filter((p) => p.listening).length;
  const iAmAPerson = me && me.kind !== "shared-mic-speaker";
  // #163: claims only while the host's voice matching is on; the first claim asks for voice consent.
  const matching = !!room.voiceMatching;
  function claim(speakerId: string, remove: boolean, voiceConsent = false) {
    if (!me) return;
    api.claimSpeaker(room.id, me.id, speakerId, remove, voiceConsent).then(
      () => { setClaimErr(null); setConsentFor(null); },
      (e) => setClaimErr(e instanceof Error ? e.message : "That didn't work"),
    );
  }
  function startClaim(speakerId: string) {
    setClaimErr(null);
    if (me?.voiceConsentAt) claim(speakerId, false, true);
    else setConsentFor(speakerId);
  }
  return (
    <div ref={box} className="relative shrink-0 max-[900px]:ml-auto">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true"
        className="flex items-center gap-2 rounded-md border border-line px-3 py-1 text-sm hover:bg-ground">
        <span className="flex -space-x-1" aria-hidden>
          {people.slice(0, 4).map((p) => <span key={p.id} className="size-2.5 rounded-full ring-2 ring-panel" style={{ background: p.color }} />)}
        </span>
        <span className="font-medium">{people.length} {people.length === 1 ? "person" : "people"}</span>
        {/* #119: nobody is listened to without it showing — a live dot and count while anyone's mic is on. */}
        {live > 0 && <span className="flex items-center gap-1.5 text-air" role="status" aria-live="polite">
          <span className="size-2 rounded-full bg-air motion-safe:animate-pulse" aria-hidden />{live} listening
        </span>}
        <span className="text-muted" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <ul aria-label="Participants" className="absolute right-0 top-full z-50 mt-2 w-72 rounded-md border border-line bg-panel p-1 shadow-lg">
          {people.map((p) => {
            const voice = p.kind === "shared-mic-speaker";
            const claimer = p.claimedBy ? people.find((q) => q.id === p.claimedBy) : undefined;
            return (
            <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded px-2 py-1.5 text-sm hover:bg-ground">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden />
              <span className="min-w-24 flex-1 truncate font-medium">{p.name}{p.id === me?.id && " (you)"}</span>
              {voice && <span className="max-w-28 shrink-0 truncate text-xs text-muted">{claimer ? (claimer.id === me?.id ? "your voice" : `${claimer.name}’s`) : "voice"}</span>}
              {room.hostId === p.id && <span className="text-muted">host</span>}
              <span title={p.listening ? "Mic on" : "Mic off"} className={`size-2 rounded-full ${p.listening ? "bg-air" : "bg-line"}`} />
              {me && (me.id === p.id || room.hostId === me.id) && (
                <button className={`rounded px-1.5 text-xs ${p.muted ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
                  title={p.muted ? "Agents ignore this voice. Click to unmute." : "Mute: agents ignore this voice"}
                  aria-pressed={p.muted} onClick={() => api.mute(room.id, me.id, p.id, !p.muted).catch(() => {})}>
                  {p.muted ? "muted" : "mute"}
                </button>
              )}
              {voice && iAmAPerson && matching && !claimer && (
                <button className="shrink-0 rounded px-1.5 text-xs font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
                  onClick={() => startClaim(p.id)}>That’s me</button>
              )}
              {voice && iAmAPerson && claimer && (claimer.id === me.id || room.hostId === me.id) && (
                <button className="shrink-0 rounded px-1.5 text-xs text-muted hover:text-ink"
                  onClick={() => claim(p.id, true)}>{claimer.id === me.id ? "Not me" : "Unclaim"}</button>
              )}
            </li>
            );
          })}
          {consentFor && (
            <li className="mx-1 mt-1 rounded-md border border-line bg-ground p-2.5 text-xs">
              <p className="text-ink">Overhear will recognise your voice on the shared mic for this session. Your voice data stays in memory only and is never saved.</p>
              <p className="mt-2 flex gap-2">
                <button className="rounded-md bg-air px-2.5 py-1 font-medium text-white"
                  onClick={() => claim(consentFor, false, true)}>Agree — that’s me</button>
                <button className="rounded-md border border-line px-2.5 py-1" onClick={() => setConsentFor(null)}>Not now</button>
              </p>
            </li>
          )}
          {claimErr && <li className="px-2 py-1 text-xs text-air">{claimErr}</li>}
        </ul>
      )}
    </div>
  );
}
