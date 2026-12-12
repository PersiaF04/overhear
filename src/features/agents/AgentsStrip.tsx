// One compact chip per agent: name, animated state dot, current task.
import type { AgentStatus } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";
import "./agents.css";

const FALLBACK: AgentStatus[] = ["Scribe", "Sketcher", "Architect"].map((name) => ({
  id: name.toLowerCase(), name, role: name, state: "listening", updatedAt: 0,
}));

function Pen() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 text-air" aria-hidden>
      <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function AgentsStrip({ room }: PanelProps) {
  const agents = room.agents.length ? room.agents : FALLBACK;
  return (
    <ul className="flex min-w-0 items-center gap-2" aria-label="Agents">
      {agents.map((a) => {
        const task = a.task ?? a.state;
        return (
          // key includes updatedAt for interrupted so the 1 s flash replays on each interruption
          <li key={a.state === "interrupted" ? `${a.id}-${a.updatedAt}` : a.id} data-state={a.state}
            title={`${a.name} (${a.state}): ${task}`}
            className="agent-chip flex min-w-0 items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1 text-sm">
            <span className="agent-dot size-2.5 shrink-0 rounded-full" aria-hidden />
            <span className="shrink-0 font-semibold">{a.name}</span>
            {a.state === "drawing" && <Pen />}
            <span className="max-w-[220px] truncate text-muted">{task}</span>
          </li>
        );
      })}
    </ul>
  );
}
