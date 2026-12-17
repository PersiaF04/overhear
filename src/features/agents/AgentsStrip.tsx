// One compact chip per agent: name, animated state dot, current task. Click a chip for its activity log.
import { useEffect, useRef, useState } from "react";
import type { AgentState, AgentStatus } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";
import "./agents.css";

const FALLBACK: AgentStatus[] = ["Scribe", "Sketcher", "Architect"].map((name) => ({
  id: name.toLowerCase(), name, role: name, state: "listening", updatedAt: 0,
}));

const STATE_WORD: Record<AgentState, string> = {
  idle: "Idle", listening: "Listening", thinking: "Thinking",
  drawing: "Drawing", waiting: "Waiting", interrupted: "Interrupted",
};
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Pen() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 text-air" aria-hidden>
      <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function AgentsStrip({ room }: PanelProps) {
  const agents = room.agents.length ? room.agents : FALLBACK;
  const [openId, setOpenId] = useState<string | null>(null);
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!openId) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpenId(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenId(null); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [openId]);
  const open = agents.find((a) => a.id === openId);
  return (
    <ul ref={ref} className="relative flex min-w-0 items-center gap-2 max-[900px]:flex-wrap" aria-label="Agents">
      {agents.map((a) => {
        const task = a.task ?? a.state;
        return (
          // key includes updatedAt for interrupted so the 1 s flash replays on each interruption
          <li key={a.state === "interrupted" ? `${a.id}-${a.updatedAt}` : a.id} className="min-w-0">
            <button type="button" data-state={a.state} aria-expanded={openId === a.id}
              title={`${a.name} (${a.state}): ${task}`}
              onClick={() => setOpenId(openId === a.id ? null : a.id)}
              className="agent-chip flex min-w-0 items-center gap-2 overflow-hidden rounded-md border border-line bg-panel px-2.5 py-1 text-sm">
              <span className="agent-dot size-2.5 shrink-0 rounded-full" aria-hidden />
              <span className="shrink-0 font-semibold">{a.name}</span>
              {a.state === "drawing" && <Pen />}
              {/* Names always fit; the task only shows when the strip has room for it (the full task is in the title and the card). */}
              <span className="hidden max-w-[220px] truncate text-muted @2xl:inline">{task}</span>
            </button>
          </li>
        );
      })}
      {open && <AgentCard agent={open} />}
    </ul>
  );
}

/** Small panel under the strip: state, current task and the last 20 log entries, newest first. */
function AgentCard({ agent: a }: { agent: AgentStatus }) {
  const log = (a.log ?? []).slice(-20).reverse();
  return (
    <div role="dialog" aria-label={`${a.name} activity`}
      className="absolute left-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-panel p-3 shadow-lg">
      <div className="agent-chip flex items-center gap-2" data-state={a.state}>
        <span className="agent-dot size-2.5 shrink-0 rounded-full" aria-hidden />
        <span className="font-semibold">{a.name}</span>
        <span className="truncate text-sm text-muted">{STATE_WORD[a.state]}{a.task ? ` · ${a.task}` : ""}</span>
      </div>
      {log.length === 0 ? (
        <p className="pt-2 text-sm text-muted">Nothing yet.</p>
      ) : (
        <ol className="flex max-h-56 flex-col gap-1 overflow-y-auto pt-2" aria-label="Recent activity">
          {log.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex gap-2 text-sm">
              <span className="shrink-0 tabular-nums text-muted">{time(e.at)}</span>
              <span className="min-w-0">{e.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
