// Quiet "Demo" button for the top bar: replay the scripted conversation or nudge the agents.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import type { PanelProps } from "../types.ts";

type Status = { kind: "ok" | "error"; text: string } | null;

export function DemoMenu({ room, me }: PanelProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  async function run(action: () => Promise<void>, done: string) {
    setBusy(true);
    setStatus(null);
    try {
      await action();
      setStatus({ kind: "ok", text: done });
      setTimeout(() => setStatus((s) => (s?.text === done ? null : s)), 2500);
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  const item = "w-full rounded-sm px-3 py-2 text-left hover:bg-ground disabled:opacity-50";
  return (
    <div ref={ref} className="relative shrink-0">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"
        className="rounded-md px-2.5 py-1 text-sm text-muted hover:bg-ground hover:text-ink">Demo</button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-50 mt-2 w-64 rounded-md border border-line bg-panel p-1 text-sm shadow-xs">
          <button role="menuitem" className={item} disabled={busy}
            onClick={() => run(() => api.replay(room.id, "demo"), "Replaying demo conversation")}>
            Replay demo conversation
          </button>
          <button role="menuitem" className={item} disabled={busy || !me}
            title={me ? undefined : "Join the room first"}
            onClick={() => me && run(() => api.nudge(room.id, me.id), "Nudge sent (ignored while a replay plays)")}>
            Ask agents now
          </button>
          {status && (
            <p role="status" className={`px-3 py-2 ${status.kind === "error" ? "text-air" : "text-muted"}`}>{status.text}</p>
          )}
        </div>
      )}
    </div>
  );
}
