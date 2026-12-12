// "Build it": turn the approved designs into a live sample app, and show its progress.
import { useEffect, useState } from "react";
import { api } from "../../lib/api.ts";
import type { PanelProps } from "../types.ts";
import { Qr } from "../share/Qr.tsx";
import { BuildSteps } from "./BuildSteps.tsx";
import { BuildPreview } from "./BuildPreview.tsx";
import { BuildChanges } from "./BuildChanges.tsx";

function useElapsed(since: number | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
}

export function BuildPanel({ room, me }: PanelProps) {
  const { build } = room;
  const isHost = !!me && me.id === room.hostId;
  const hasDesign = room.canvas.length > 0;
  const running = build.status === "building" || build.status === "deploying";
  const elapsed = useElapsed(build.startedAt, running);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (!me || busy) return;
    setBusy(true); setError(null);
    try { await api.build(room.id, me.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function saveRepo() {
    if (!me || busy) return;
    setBusy(true); setError(null);
    try { await api.saveRepo(room.id, me.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const startButton = (label: string) => isHost
    ? <button type="button" className="btn btn-air h-10 w-full" disabled={busy} onClick={start}>{busy ? "Starting…" : label}</button>
    : <p className="text-sm text-muted">Host can build this.</p>;

  return (
    <section className="flex flex-col gap-2 px-4 pb-4">
      <h2 className="panel-title !px-0">Build</h2>
      {(running || build.status === "live") && (
        <>
          <BuildSteps build={build} />
          {running && <p className="text-right font-mono text-sm text-muted">{elapsed}s</p>}
          <BuildPreview roomId={room.id} rev={build.previewRev} />
          <BuildChanges room={room} me={me} />
        </>
      )}
      {build.status === "live" && build.url && (
        <div className="flex items-center gap-3">
          <Qr url={build.url} size={120} label="QR code of the live app" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold"><span className="size-2 rounded-full bg-air" aria-hidden />Live</p>
            <a href={build.url} target="_blank" rel="noreferrer" className="break-all text-sm underline">{build.url}</a>
            <p className="text-sm text-muted">Scan to try it</p>
          </div>
        </div>
      )}
      {build.status === "live" && build.url && (build.repo
        ? <a href={build.repo} target="_blank" rel="noopener noreferrer" className="text-sm underline">Open repo ↗</a>
        : build.repoSaving
          ? <p className="text-sm text-muted" aria-live="polite">Saving to GitHub…</p>
          : isHost && <button type="button" className="btn h-10 w-full" disabled={busy} onClick={saveRepo}>Save to GitHub</button>)}
      {build.status === "live" && build.repoError && !build.repoSaving && <p role="alert" className="text-sm text-air">{build.repoError}</p>}
      {build.status === "failed" && (
        <>
          <p role="alert" className="text-sm text-air">{build.error ?? "The build failed."}</p>
          {startButton("Retry")}
        </>
      )}
      {(build.status === "idle" || (build.status === "live" && !build.url)) && (
        hasDesign ? startButton("Build it") : <p className="text-sm text-muted">Approve a design, then build it.</p>
      )}
      {error && <p role="alert" className="text-sm text-air">{error}</p>}
    </section>
  );
}
