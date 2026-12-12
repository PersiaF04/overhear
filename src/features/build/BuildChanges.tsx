// Steer the app: ask for a change, the host decides on suggestions, and Undo goes back a version.
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api.ts";
import { appSrc } from "../app/LiveApp.tsx";
import type { PanelProps } from "../types.ts";
import type { BuildChange } from "../../shared/contract.ts";

const STATUS_WORD: Record<BuildChange["status"], string> = {
  suggested: "waiting for the host",
  queued: "queued",
  applying: "applying…",
  applied: "done",
  rejected: "not now",
  failed: "didn't work",
};

export function BuildChanges({ room, me }: PanelProps) {
  const { build } = room;
  const isHost = !!me && me.id === room.hostId;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = build.changes ?? [];
  const versions = build.versions ?? [];
  const suggested = isHost ? changes.filter((c) => c.status === "suggested") : [];
  const timeline = [
    ...versions.map((v) => ({ at: v.at, key: `v${v.n}`, url: v.url, text: v.change ? `Version ${v.n} — ${v.change}` : `Version ${v.n}` })),
    ...changes.filter((c) => c.status !== "suggested")
      .map((c) => ({ at: c.at, key: c.id, url: undefined as string | undefined, text: `${c.by} asked: ${c.text} — ${STATUS_WORD[c.status]}` })),
  ].sort((a, b) => a.at - b.at);

  async function post(fn: () => Promise<unknown>) {
    if (!me || busy) return;
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const ask = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (t) void post(() => api.buildChange(room.id, me!.id, t)).then(() => setText(""));
  };

  return (
    <div className="flex flex-col gap-2">
      {me && (
        <form onSubmit={ask} className="flex gap-1.5">
          <input className="field h-10 min-w-0 flex-1 text-sm" value={text} maxLength={200}
            placeholder="Change something…" aria-label="Change something"
            onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="btn h-10 shrink-0" disabled={busy || !text.trim()}>Ask</button>
        </form>
      )}
      {suggested.map((c) => (
        <div key={c.id} className="flex flex-col gap-1.5 rounded-md border border-line bg-ground p-2">
          <p className="text-sm">{c.by} asked: {c.text}</p>
          <div className="flex gap-1.5">
            <button type="button" className="btn btn-air h-8 flex-1 text-sm" disabled={busy}
              onClick={() => post(() => api.buildChangeDecision(room.id, me!.id, c.id, "apply"))}>Apply</button>
            <button type="button" className="btn h-8 flex-1 text-sm" disabled={busy}
              onClick={() => post(() => api.buildChangeDecision(room.id, me!.id, c.id, "reject"))}>Not now</button>
          </div>
        </div>
      ))}
      {timeline.length > 0 && (
        <ol className="flex flex-col gap-1" aria-label="What changed">
          {timeline.map((t) => (
            <li key={t.key} className="text-sm text-muted">
              {t.url ? (
                <a href={appSrc(t.url)} className="underline decoration-line hover:text-ink"
                  onClick={(e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent("overhear:open-app", { detail: t.url })); }}>
                  {t.text}
                </a>
              ) : t.text}
            </li>
          ))}
        </ol>
      )}
      {isHost && versions.length >= 2 && (
        <button type="button" className="btn h-10 w-full" disabled={busy}
          onClick={() => post(() => api.buildUndo(room.id, me!.id))}>
          Undo last change
        </button>
      )}
      {error && <p role="alert" className="text-sm text-air">{error}</p>}
    </div>
  );
}
