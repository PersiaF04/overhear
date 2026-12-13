import { useState } from "react";
import { api } from "../../lib/api.ts";
import type { Note, Recap } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";

/** #121 (docs/recap.md): what the meeting left behind — an overlay any member can open,
 * copy as Markdown or download; the host can also push the todos to GitHub issues. */
export function RecapView({ room, me }: PanelProps) {
  const [open, setOpen] = useState(false);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [issues, setIssues] = useState<Map<string, string>>(new Map());
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState(false);
  const isHost = !!me && room.hostId === me.id;
  const repoName = room.repo?.fullName ?? repo.trim();

  async function show() {
    setOpen(true);
    if (recap || !me) return;
    try { setRecap(await api.recap(room.id)); }
    catch (e) { setErr(e instanceof Error ? e.message : "Couldn't get the recap"); }
  }
  async function copyMd() {
    const ok = await api.recapMarkdown(room.id).then((md) => navigator.clipboard.writeText(md).then(() => true, () => false), () => false);
    setCopied(ok);
    setTimeout(() => setCopied(false), 1500);
  }
  async function downloadMd() {
    try {
      const url = URL.createObjectURL(new Blob([await api.recapMarkdown(room.id)], { type: "text/markdown" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `overhear-${room.id}-recap.md` });
      a.click();
      URL.revokeObjectURL(url);
    } catch { setErr("Couldn't download the recap"); }
  }
  async function exportTodos() {
    if (!me || busy || !repoName) return;
    setBusy(true); setErr(null);
    try {
      const { issues: made } = await api.exportGithubIssues(room.id, me.id, repoName);
      setIssues((m) => { const next = new Map(m); for (const i of made) next.set(i.noteId, i.url); return next; });
    } catch (e) { setErr(e instanceof Error ? e.message : "Export didn't work"); }
    finally { setBusy(false); }
  }

  if (!me || me.kind === "shared-mic-speaker") return null;
  return (
    <>
      <button className="shrink-0 rounded-md border border-line px-3 py-1 text-sm hover:bg-ground" onClick={() => void show()}>Recap</button>
      {open && (
        <div role="dialog" aria-label="Recap" className="fixed inset-0 z-[60] flex flex-col bg-ground p-0 md:p-6">
          <div className="flex items-center gap-3 border-b border-line bg-panel px-4 py-2 md:rounded-t-lg">
            <span className="size-2.5 rounded-full bg-air" aria-hidden />
            <span className="text-sm font-semibold">Recap{recap ? ` · ${recap.date}` : ""}</span>
            <button className="ml-auto rounded-md border border-line px-2.5 py-1 text-sm hover:bg-ground" onClick={() => void copyMd()}>
              {copied ? "Copied" : "Copy Markdown"}
            </button>
            <button className="rounded-md border border-line px-2.5 py-1 text-sm hover:bg-ground" onClick={() => void downloadMd()}>Download</button>
            <button className="btn h-9 px-3 text-sm" onClick={() => setOpen(false)}>Close</button>
          </div>
          <div className="w-full max-w-2xl flex-1 self-center overflow-y-auto px-4 py-4 text-sm">
            {!recap && !err && <p className="text-muted">Putting the recap together…</p>}
            {recap && (
              <>
                {recap.summary && <p className="mb-4">{recap.summary}</p>}
                <p className="mb-4 text-xs text-muted">{recap.title} · {recap.people.join(", ")}</p>
                <Section title="Decisions" notes={recap.decisions} issues={issues} />
                <Section title="To-dos" notes={recap.todos} issues={issues} showPriority />
                <Section title="Open questions" notes={recap.questions} issues={issues} />
                <Section title="Ideas" notes={recap.ideas} issues={issues} />
                <Section title="Flagged" notes={recap.flags} issues={issues} />
                {recap.drawings.length > 0 && (
                  <section className="mb-4">
                    <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">Drawings</h2>
                    <ul>{recap.drawings.map((d) => <li key={d.id} className="py-0.5">{d.title} <span className="text-muted">v{d.version}</span></li>)}</ul>
                  </section>
                )}
                {recap.app && (
                  <section className="mb-4">
                    <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">The app</h2>
                    <a className="text-air underline" href={recap.app.url} target="_blank" rel="noopener noreferrer">{recap.app.url}</a>
                    <span className="text-muted"> · {recap.app.versions.length} {recap.app.versions.length === 1 ? "version" : "versions"}</span>
                  </section>
                )}
                {isHost && (
                  <section className="mt-2 border-t border-line pt-3">
                    <div className="flex items-center gap-2">
                      <button className="btn h-9 px-3 text-sm" onClick={() => void exportTodos()} disabled={busy || !repoName}>
                        {busy ? "Exporting…" : "Export todos to GitHub"}
                      </button>
                      {!room.repo && (
                        <input className="field h-9 w-44 px-2 text-sm" value={repo} placeholder="owner/repo" aria-label="GitHub repo"
                          onChange={(e) => setRepo(e.target.value)} />
                      )}
                      {room.repo && <span className="text-xs text-muted">into {room.repo.fullName}</span>}
                    </div>
                  </section>
                )}
              </>
            )}
            {err && <p role="alert" className="mt-2 text-air">{err}</p>}
          </div>
        </div>
      )}
    </>
  );
}

function Section({ title, notes, issues, showPriority }: { title: string; notes: Note[]; issues: Map<string, string>; showPriority?: boolean }) {
  if (!notes.length) return null;
  return (
    <section className="mb-4">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
      <ul>
        {notes.map((n) => {
          const url = issues.get(n.id) ?? n.exported?.github;
          return (
            <li key={n.id} className="flex items-baseline gap-2 py-0.5">
              <span className="min-w-0 flex-1">{n.text}</span>
              {showPriority && n.priority && n.priority !== "normal" && <span className={`shrink-0 text-xs ${n.priority === "high" ? "text-air" : "text-muted"}`}>{n.priority}</span>}
              {url && <a className="shrink-0 text-xs text-muted underline hover:text-ink" href={url} target="_blank" rel="noopener noreferrer">issue ↗</a>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
