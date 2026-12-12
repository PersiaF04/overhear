import { useState, type FormEvent } from "react";
import { joinRoom, lastName, loadIdentity } from "./lib/api.ts";
import { useRoom } from "./lib/useRoom.ts";
import { TopBar } from "./TopBar.tsx";
import { TranscriptRail } from "./features/transcript/TranscriptRail.tsx";
import { CanvasArea } from "./features/canvas/CanvasArea.tsx";
import { ApprovalsPanel } from "./features/approvals/ApprovalsPanel.tsx";
import { NotesPanel } from "./features/notes/NotesPanel.tsx";
import { BuildPanel } from "./features/build/BuildPanel.tsx";
import { SpokenToggle } from "./features/voice/SpokenToggle.tsx";

export function Room({ roomId }: { roomId: string }) {
  const [pid, setPid] = useState(() => loadIdentity(roomId)?.participantId ?? null);
  const { room, me, error } = useRoom(roomId, pid);

  if (!room) return (
    <main className="grid h-full place-items-center text-xl text-muted">
      {error ? <a href="/" className="underline">Room {roomId} not found. Start a new one</a> : `Connecting to ${roomId}…`}
    </main>
  );
  if (!pid) return <JoinPrompt roomId={roomId} onJoined={setPid} />;

  const props = { room, me };
  return (
    <div className="grid h-full grid-cols-[320px_1fr_360px] grid-rows-[56px_1fr] overflow-hidden">
      <TopBar {...props} />
      <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel"><TranscriptRail {...props} /></aside>
      <main className="relative min-h-0 min-w-0"><CanvasArea {...props} /><SpokenToggle {...props} /></main>
      <aside className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_minmax(0,1fr)] border-l border-line bg-panel">
        <div className="border-b border-line"><BuildPanel {...props} /></div>
        <div className="min-h-0 overflow-y-auto border-b border-line"><ApprovalsPanel {...props} /></div>
        <div className="min-h-0 overflow-y-auto"><NotesPanel {...props} /></div>
      </aside>
    </div>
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
