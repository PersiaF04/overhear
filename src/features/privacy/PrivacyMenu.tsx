import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import type { PanelProps } from "../types.ts";

/** #119 (docs/privacy.md): what the room keeps and for how long. Everyone gets Export;
 * the host also gets retention, wipe-transcript and delete-room — each destructive
 * action is a two-click confirm, not a modal. */
export function PrivacyMenu({ room, me }: PanelProps) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [days, setDays] = useState("");
  const [confirm, setConfirm] = useState<"transcript" | "room" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!me || me.kind === "shared-mic-speaker") return null;
  const isHost = room.hostId === me.id;
  const run = (p: Promise<unknown>) => p.then(() => setErr(null), (e) => setErr(e instanceof Error ? e.message : "That didn't work"));
  function saveDays() {
    const n = Math.round(Number(days));
    if (n < 1) { setErr("Give a number of days, 1 or more"); return; }
    void run(api.setRetention(room.id, me!.id, n));
  }
  async function download() {
    try {
      const url = URL.createObjectURL(await api.exportData(room.id));
      const a = Object.assign(document.createElement("a"), { href: url, download: `overhear-${room.id}.json` });
      a.click();
      URL.revokeObjectURL(url);
      setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Couldn't export the room"); }
  }
  return (
    <div ref={box} className="relative shrink-0 max-[900px]:static">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true"
        className="rounded-md border border-line px-3 py-1 text-sm hover:bg-ground">Privacy</button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-md border border-line bg-panel p-3 text-sm shadow-lg max-[900px]:fixed max-[900px]:left-3 max-[900px]:right-3 max-[900px]:top-14 max-[900px]:w-auto">
          <p className="text-muted">Audio is never stored — only the text. Everyone can see who is listening.</p>
          <button className="mt-2 rounded-md border border-line px-2.5 py-1.5 hover:bg-ground" onClick={() => void download()}>
            Download everything (JSON)
          </button>
          {isHost && (
            <div className="mt-3 border-t border-line pt-3">
              <label className="flex items-center gap-2">
                <span className="flex-1 text-muted">Keep for</span>
                <input className="field w-16 px-2 py-1" type="number" min={1} inputMode="numeric"
                  placeholder={room.retentionDays != null ? String(room.retentionDays) : "30"}
                  value={days} onChange={(e) => setDays(e.target.value)} />
                <span className="text-muted">days</span>
                <button className="rounded-md border border-line px-2 py-1 hover:bg-ground" onClick={saveDays} disabled={!days}>Save</button>
              </label>
              <p className="mt-1 text-xs text-muted">Quiet rooms delete themselves{room.retentionDays ? ` after ${room.retentionDays} days` : ""}.</p>
              <label className="mt-3 flex items-center gap-2">
                <input type="checkbox" checked={!!room.voiceMatching}
                  onChange={(e) => void run(api.setVoiceMatching(room.id, me!.id, e.target.checked))} />
                <span className="flex-1">Voice matching</span>
              </label>
              <p className="mt-1 text-xs text-muted">The shared mic can match voices so people can say "That's me". Voice data stays in memory only; switching this off unclaims every voice.</p>
              <div className="mt-3 flex flex-col gap-1.5">
                {(["transcript", "room"] as const).map((what) => (
                  confirm === what ? (
                    <p key={what} className="flex items-center gap-2">
                      <span className="flex-1 text-air">{what === "room" ? "Delete the whole room?" : "Wipe every line said?"}</span>
                      <button className="rounded-md bg-air px-2 py-1 text-white" onClick={() => { setConfirm(null); void run(api.deleteData(room.id, me!.id, what)); }}>Yes, delete</button>
                      <button className="rounded-md border border-line px-2 py-1" onClick={() => setConfirm(null)}>Keep</button>
                    </p>
                  ) : (
                    <button key={what} className="w-fit rounded-md border border-line px-2.5 py-1.5 text-muted hover:bg-ground hover:text-ink"
                      onClick={() => setConfirm(what)}>
                      {what === "room" ? "Delete the room" : "Delete the transcript"}
                    </button>
                  )
                ))}
              </div>
            </div>
          )}
          {err && <p className="mt-2 text-air">{err}</p>}
        </div>
      )}
    </div>
  );
}
