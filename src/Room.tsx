import { useEffect, useState, type FormEvent } from "react";
import { api, joinRoom, lastName, loadIdentity } from "./lib/api.ts";
import type { Participant } from "./shared/contract.ts";
import { useRoom } from "./lib/useRoom.ts";
import { TopBar } from "./TopBar.tsx";
import { TranscriptRail } from "./features/transcript/TranscriptRail.tsx";
import { CanvasArea } from "./features/canvas/CanvasArea.tsx";
import { ApprovalsPanel } from "./features/approvals/ApprovalsPanel.tsx";
import { NotesPanel } from "./features/notes/NotesPanel.tsx";
import { BuildPanel } from "./features/build/BuildPanel.tsx";
import { SpokenToggle } from "./features/voice/SpokenToggle.tsx";
import { useSpeech } from "./features/transcript/useSpeech.ts";
import { AgentsStrip } from "./features/agents/AgentsStrip.tsx";
import { ResearchPopup } from "./features/research/ResearchPopup.tsx";
import { LiveApp } from "./features/app/LiveApp.tsx";
import { TrialNotice } from "./features/trial/TrialNotice.tsx";

export function Room({ roomId }: { roomId: string }) {
  const [pid, setPid] = useState(() => { const me = loadIdentity(roomId); return me?.key ? me.participantId : null; });
  const [consentSkipped, setConsentSkipped] = useState(false);
  // #132: a dead saved identity got cleared by a 403 — ask for the name again.
  useEffect(() => {
    const rejoin = () => { setPid(null); setConsentSkipped(false); };
    addEventListener("overhear:rejoin", rejoin);
    return () => removeEventListener("overhear:rejoin", rejoin);
  }, []);
  const { room, me, error, deleted } = useRoom(roomId, pid);
  const phone = useNarrow();

  if (deleted) return (
    <main className="grid h-full place-items-center text-xl text-muted">
      <a href="/" className="underline">This room was deleted. Back to the start</a>
    </main>
  );
  if (!room) return (
    <main className="grid h-full place-items-center text-xl text-muted">
      {error ? <a href="/" className="underline">Room {roomId} not found. Start a new one</a> : `Connecting to ${roomId}…`}
    </main>
  );
  if (!pid) return <JoinPrompt roomId={roomId} onJoined={setPid} />;
  // #119: nobody's voice is used until they agree — people only, not voice helpers' speaker rows.
  if (me && me.kind !== "shared-mic-speaker" && !me.consentedAt && !consentSkipped)
    return <ConsentPrompt roomId={roomId} me={me} onSkip={() => setConsentSkipped(true)} />;

  const props = { room, me };
  if (phone) return <><PhoneRoom {...props} /><ResearchPopup {...props} /><LiveApp {...props} /><TrialNotice {...props} /></>;
  return (
    <>
    <ResearchPopup {...props} />
    <LiveApp {...props} />
    <TrialNotice {...props} />
    <div className="grid h-full grid-cols-[320px_1fr_360px] grid-rows-[56px_1fr] overflow-hidden">
      <TopBar {...props} />
      <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel"><TranscriptRail {...props} /></aside>
      <main className="relative min-h-0 min-w-0"><CanvasArea {...props} /><SpokenToggle {...props} /></main>
      <aside className="grid min-h-0 grid-rows-[minmax(0,auto)_minmax(0,1fr)_minmax(0,1fr)] border-l border-line bg-panel">
        {/* The build view grows (steps, preview, timeline): cap it and let it scroll so Save to GitHub stays reachable. */}
        <div className="max-h-[60vh] min-h-0 overflow-y-auto border-b border-line"><BuildPanel {...props} /></div>
        <div className="min-h-0 overflow-y-auto border-b border-line"><ApprovalsPanel {...props} /></div>
        <div className="min-h-0 overflow-y-auto"><NotesPanel {...props} /></div>
      </aside>
    </div>
    </>
  );
}

function JoinPrompt({ roomId, onJoined }: { roomId: string; onJoined: (id: string) => void }) {
  const [name, setName] = useState(lastName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try { onJoined(await joinRoom(roomId, name.trim())); } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <main className="grid h-full place-items-center px-6">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-3">
        <h1 className="text-3xl font-semibold">Join room <span className="font-mono">{roomId}</span></h1>
        <input className="field" autoFocus value={name} maxLength={40} placeholder="Your name"
          onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-air h-12 text-base" disabled={busy}>Join</button>
        {error && <p role="alert" className="text-air">{error}</p>}
      </form>
    </main>
  );
}

/** #119: one plain step before the room — agreeing lets the server listen and take what you say.
 * Watching without agreeing is allowed; a server without the consent route (404) skips the step. */
function ConsentPrompt({ roomId, me, onSkip }: { roomId: string; me: Participant; onSkip: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function agree() {
    if (busy) return;
    setBusy(true);
    try {
      await api.consent(roomId, me.id);
    } catch (err) {
      if ((err as { status?: number }).status === 404) { onSkip(); return; } // older server: no consent route
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="grid h-full place-items-center px-6">
      <div className="flex w-full max-w-sm flex-col gap-3">
        <h1 className="text-3xl font-semibold">Before you join</h1>
        <p className="text-muted">This room turns what you say into text and notes for everyone here. Audio is never stored.</p>
        <button className="btn btn-air h-12 text-base" onClick={agree} disabled={busy}>
          {busy ? "Joining…" : "Agree and join"}
        </button>
        <button className="text-sm text-muted underline underline-offset-2" onClick={onSkip}>Just watch for now</button>
        {error && <p role="alert" className="text-air">{error}</p>}
      </div>
    </main>
  );
}

const NARROW = "(max-width: 900px)";

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

type Tab = "talk" | "canvas" | "approve" | "notes";

/** Phones: the top bar scrolls sideways and one panel shows at a time, picked from a bottom tab bar.
 * #203: the mic session lives here, not in Talk — leaving Talk must not stop it, so a Listening
 * strip with a Stop button sits above the tabs whenever it's on and Talk isn't showing. */
function PhoneRoom(props: Parameters<typeof TopBar>[0]) {
  const [tab, setTab] = useState<Tab>("talk");
  const speech = useSpeech(props.room.id, props.me?.id ?? null);
  const pending = props.room.proposals.filter((p) => p.status === "pending").length;
  const tabs: [Tab, string][] = [["talk", "Talk"], ["canvas", "Canvas"], ["approve", pending ? `Approve (${pending})` : "Approve"], ["notes", "Notes"]];
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="relative z-40 h-14 shrink-0 [&>header]:h-full [&>header]:gap-2 [&>header]:px-3"><TopBar {...props} /></div>
      <div className="relative min-h-0 flex-1 overflow-y-auto bg-panel">
        {tab === "talk" && (
          <>
            <div className="sticky top-0 z-30 border-b border-line bg-panel px-3 py-1.5"><AgentsStrip {...props} /></div>
            <TranscriptRail {...props} speech={speech} />
          </>
        )}
        {tab === "canvas" && <div className="relative h-full"><CanvasArea {...props} /><SpokenToggle {...props} /></div>}
        {tab === "approve" && <><div className="border-b border-line"><BuildPanel {...props} /></div><ApprovalsPanel {...props} /></>}
        {tab === "notes" && <NotesPanel {...props} />}
      </div>
      {speech.listening && tab !== "talk" && (
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-panel px-3 py-2" role="status">
          <span className="size-2 rounded-full bg-air motion-safe:animate-pulse" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm">Listening{speech.interim ? ` — ${speech.interim}` : ""}</span>
          <button className="rounded-md border border-line px-3 py-1 text-sm hover:bg-ground" onClick={speech.stop}>Stop</button>
        </div>
      )}
      <nav className="grid shrink-0 grid-cols-4 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)]" aria-label="Panels">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}
            className={`h-12 text-sm font-medium ${tab === id ? "text-air" : "text-muted"}`}>{label}</button>
        ))}
      </nav>
    </div>
  );
}
