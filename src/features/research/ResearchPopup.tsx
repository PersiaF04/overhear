import { useMemo, useState } from "react";
import type { PanelProps } from "../types.ts";
import { linkify } from "../../lib/linkify.ts";

type Link = { url: string; host: string; path: string };
const firstLink = (text: string) => linkify(text).find((p): p is Link => "url" in p);

type Job = { id: string; task: string; live?: string; results: { text: string; url?: string; host?: string }[] };

/** Reads the Researcher's lines ("On it:", "Watch the browser live:", "Research:") into the latest job. */
export function latestJob(lines: { id: string; speakerName: string; text: string }[]): Job | null {
  let job: Job | null = null;
  for (const u of lines) {
    if (u.speakerName !== "Researcher") continue;
    if (u.text.startsWith("On it:")) job = { id: u.id, task: u.text.slice(6).trim(), results: [] };
    else if (!job) continue;
    else if (u.text.startsWith("Watch the browser live:")) job.live = firstLink(u.text)?.url;
    else if (u.text.startsWith("Research:")) {
      const text = u.text.slice(9).trim();
      const link = firstLink(text);
      job.results.push({ text: text.replace(link?.url ?? "\u0000", "").replace(/\s*[-–]\s*$/, "").trim() || text, url: link?.url, host: link?.host });
    }
  }
  return job;
}

const openLive = (url: string) => window.open(url, "overhear-live", "width=1100,height=760,noopener");

/** A floating card that makes research obvious: what it's doing, a big Watch live button, then the results. */
export function ResearchPopup({ room }: PanelProps) {
  const job = useMemo(() => latestJob(room.transcript), [room.transcript]);
  const [closed, setClosed] = useState<string | null>(null);
  if (!job || closed === job.id + job.results.length) return null;
  const done = job.results.length > 0;
  return (
    <aside role="status" aria-live="polite"
      className="fixed bottom-16 right-4 z-50 w-[min(380px,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-4 shadow-xl md:bottom-6">
      <div className="mb-1 flex items-center gap-2">
        <span className={`size-2.5 rounded-full ${done ? "bg-ink" : "animate-pulse bg-air"}`} aria-hidden />
        <span className="text-sm font-semibold">{done ? "Research done" : "Researcher is browsing…"}</span>
        <button className="ml-auto text-muted hover:text-ink" aria-label="Close" onClick={() => setClosed(job.id + job.results.length)}>✕</button>
      </div>
      <p className="mb-3 text-sm text-muted">{job.task}</p>
      {job.live && (
        <button className={`btn mb-3 h-10 w-full text-sm ${done ? "" : "btn-air"}`} onClick={() => openLive(job.live!)}>Watch the browser live ↗</button>
      )}
      {done && (
        <ol className="flex flex-col gap-2">
          {job.results.map((r, i) => (
            <li key={i} className="rounded-md border border-line p-2 text-sm">
              <div>{r.text}</div>
              {r.url && (
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-air underline">
                  Open on {r.host} ↗
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
