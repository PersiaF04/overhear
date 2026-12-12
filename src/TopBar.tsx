import { api } from "./lib/api.ts";
import { useState } from "react";
import type { PanelProps } from "./features/types.ts";
import { AgentsStrip } from "./features/agents/AgentsStrip.tsx";
import { DemoMenu } from "./features/demo/DemoMenu.tsx";
import { JoinQr } from "./features/share/JoinQr.tsx";

export function TopBar({ room, me }: PanelProps) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy() {
    const ok = await navigator.clipboard?.writeText(`${location.origin}/r/${room.id}`).then(() => true, () => false);
    setCopied(ok ? "Copied" : "Copy failed");
    setTimeout(() => setCopied(null), 1500);
  }
  return (
    <header className="col-span-3 flex items-center gap-6 border-b border-line bg-panel px-4">
      <a href="/" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
        <span className="size-2.5 rounded-full bg-air" aria-hidden />Overhear
      </a>
      <button onClick={copy} title="Copy room link" className="flex items-center gap-2 rounded-md border border-line px-3 py-1 hover:bg-ground">
        <span className="font-mono text-xl font-semibold tracking-[0.2em]">{room.id}</span>
        <span className="text-sm text-muted">{copied ?? "Copy link"}</span>
      </button>
      <JoinQr roomId={room.id} />
      <div id="agents-slot" className="min-w-0 flex-1"><AgentsStrip room={room} me={me} /></div>
      <ul className="flex items-center gap-2" aria-label="Participants">
        {room.participants.map((p) => (
          <li key={p.id} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-sm">
            <span className="size-2.5 rounded-full" style={{ background: p.color }} aria-hidden />
            <span className="font-medium">{p.name}{p.id === me?.id && " (you)"}</span>
            {room.hostId === p.id && <span className="text-muted">host</span>}
            <span title={p.listening ? "Mic on" : "Mic off"}
              className={`size-2 rounded-full ${p.listening ? "bg-air" : "bg-line"}`} />
            {me && (me.id === p.id || room.hostId === me.id) && (
              <button className={`rounded px-1.5 text-xs ${p.muted ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
                title={p.muted ? "Agents ignore this voice. Click to unmute." : "Mute: agents ignore this voice"}
                aria-pressed={p.muted} onClick={() => api.mute(room.id, me.id, p.id, !p.muted).catch(() => {})}>
                {p.muted ? "muted" : "mute"}
              </button>
            )}
          </li>
        ))}
      </ul>
      <DemoMenu room={room} me={me} />
    </header>
  );
}
