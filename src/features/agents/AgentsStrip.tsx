// Placeholder: lane #5 replaces this file. Renders inside the top bar's #agents-slot.
import type { PanelProps } from "../types.ts";

export function AgentsStrip({ room }: PanelProps) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted">
      {room.agents.map((a) => <span key={a.id}>{a.name}</span>)}
    </div>
  );
}
