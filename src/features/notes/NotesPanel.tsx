// Live notes from the conversation, grouped by kind, high priority first; people can edit, reprioritise or remove them.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import type { Note, NoteKind, Participant, RoomState } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";

const GROUPS: [NoteKind, string][] = [["flag", "Needs a decision"], ["decision", "Decisions"], ["idea", "Ideas"], ["question", "Questions"], ["todo", "Todos"]];
const rank = (n: Note) => (n.priority === "high" ? 0 : n.priority === "low" ? 2 : 1);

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

export function NotesPanel({ room, me }: PanelProps) {
  const fresh = useFreshIds(room.notes);
  const groups = GROUPS.map(([kind, label]) => ({
    kind, label, notes: room.notes.filter((n) => n.kind === kind).sort((a, b) => rank(a) - rank(b) || b.at - a.at),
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
              <NoteRow key={n.id} room={room} me={me} note={n} fresh={fresh.has(n.id)} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function NoteRow({ room, me, note: n, fresh }: { room: RoomState; me: Participant | null; note: Note; fresh: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Parameters<typeof api.updateNote>[3]) => {
    if (!me) return;
    api.updateNote(room.id, me.id, n.id, p).catch((e) => setError((e as Error).message));
  };
  const saveEdit = () => {
    setEditing(false);
    const t = draft.trim();
    if (t && t !== n.text) patch({ text: t });
  };

  return (
    <li className={`rounded-sm px-2 py-1 text-sm transition-colors duration-700 ${n.kind === "flag" ? "border-l-2 border-air bg-air/10 font-medium" : fresh ? "bg-air/10" : "bg-transparent"}`}>
      {editing ? (
        <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); saveEdit(); }}>
          <input className="field h-7 min-w-0 flex-1 px-1.5 text-sm" value={draft} maxLength={300} autoFocus
            onChange={(e) => setDraft(e.target.value)} onBlur={saveEdit}
            onKeyDown={(e) => e.key === "Escape" && setEditing(false)} />
          <button type="submit" className="btn h-7 shrink-0 px-2 text-xs">Save</button>
        </form>
      ) : (
        <div className="flex items-start gap-1.5">
          <span className="min-w-0 flex-1">
            {n.text}{n.by && <span className="text-muted"> — {n.by}</span>}
            {n.editedBy && <span className="text-muted"> · edited by {n.editedBy}</span>}
          </span>
          {me && (
            <span className="flex shrink-0 items-center gap-1.5">
              <select aria-label="Priority" value={n.priority ?? "normal"} title="Priority"
                className={`h-6 rounded-sm border border-line bg-panel px-0.5 text-xs ${n.priority === "high" ? "font-semibold text-air" : "text-muted"}`}
                onChange={(e) => patch({ priority: e.target.value as Note["priority"] })}>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
              <button type="button" className="text-xs text-muted underline" onClick={() => { setDraft(n.text); setEditing(true); }}>Edit</button>
              <button type="button" className="text-xs text-muted underline" onClick={() => patch({ remove: true })}>Remove</button>
            </span>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-0.5 text-xs text-air">{error}</p>}
    </li>
  );
}
