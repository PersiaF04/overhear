// Live notes from the conversation, grouped by kind, newest first; fresh ones flash for 2 s.
import { useEffect, useRef, useState } from "react";
import type { Note, NoteKind } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";

const GROUPS: [NoteKind, string][] = [["flag", "Needs a decision"], ["decision", "Decisions"], ["idea", "Ideas"], ["question", "Questions"], ["todo", "Todos"]];

/** Ids of notes that arrived after the first render, kept for 2 s. */
function useFreshIds(notes: Note[]): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!seen.current) { seen.current = new Set(notes.map((n) => n.id)); return; }
    const added = notes.filter((n) => !seen.current!.has(n.id)).map((n) => n.id);
    if (!added.length) return;
    added.forEach((id) => seen.current!.add(id));
    setFresh((s) => new Set([...s, ...added]));
    // No cleanup: a later batch must not cancel this one's fade.
    setTimeout(() => setFresh((s) => new Set([...s].filter((id) => !added.includes(id)))), 2000);
  }, [notes]);
  return fresh;
}

export function NotesPanel({ room }: PanelProps) {
  const fresh = useFreshIds(room.notes);
  const groups = GROUPS.map(([kind, label]) => ({
    kind, label, notes: room.notes.filter((n) => n.kind === kind).sort((a, b) => b.at - a.at),
  })).filter((g) => g.notes.length > 0);
  return (
    <section>
      <h2 className="panel-title">Notes</h2>
      {groups.length === 0 && <p className="px-4 text-sm text-muted">Ideas, decisions, questions and todos land here. Disagreements get flagged.</p>}
      {groups.map((g) => (
        <div key={g.kind} className="px-4 pb-3">
          <h3 className="pb-1 text-sm font-semibold">{g.label} <span className="font-normal text-muted">{g.notes.length}</span></h3>
          <ul className="flex flex-col gap-1">
            {g.notes.map((n) => (
              <li key={n.id} className={`rounded-sm px-2 py-1 text-sm transition-colors duration-700 ${n.kind === "flag" ? "border-l-2 border-air bg-air/10 font-medium" : fresh.has(n.id) ? "bg-air/10" : "bg-transparent"}`}>
                {n.text}{n.by && <span className="text-muted"> — {n.by}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
