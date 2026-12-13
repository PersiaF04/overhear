// After the meeting (#121, docs/recap.md): a deterministic recap of a room, plus an optional model-written summary.
import type { Note, Recap, RoomState } from "../../src/shared/contract.ts";
import type { RunModel } from "../ports.ts";

const RANK = { high: 0, normal: 1, low: 2 } as const;

/** Everything except the summary, straight from RoomState. Same room in, same recap out. */
export function buildRecap(room: RoomState, now: () => number = Date.now): Recap {
  const of = (kind: Note["kind"]) => room.notes.filter((n) => n.kind === kind);
  const todos = of("todo").sort((a, b) => RANK[a.priority ?? "normal"] - RANK[b.priority ?? "normal"]);
  const url = room.build.url;
  return {
    roomId: room.id,
    title: room.title,
    date: new Date(room.transcript[0]?.at ?? now()).toISOString().slice(0, 10),
    people: room.participants.map((p) => p.name),
    decisions: of("decision"), todos, questions: of("question"), ideas: of("idea"), flags: of("flag"),
    drawings: (room.drawings ?? []).map((d) => ({ id: d.id, title: d.title, version: d.version })),
    ...(url ? { app: { url, versions: room.build.versions ?? [] } } : {}),
    version: room.version,
  };
}

const line = (n: Note) => `- ${n.priority && n.priority !== "normal" ? `**${n.priority}** ` : ""}${n.text}${n.by ? ` (${n.by})` : ""}`;

export function toMarkdown(r: Recap): string {
  const out = [`# ${r.title}`, "", `${r.date} · ${r.people.join(", ") || "no one joined"}`, ""];
  if (r.summary) out.push(r.summary, "");
  const section = (title: string, rows: string[]) => { if (rows.length) out.push(`## ${title}`, "", ...rows, ""); };
  section("Decisions", r.decisions.map(line));
  section("Todos", r.todos.map((n) => line(n) + (n.exported?.github ? ` → ${n.exported.github}` : "")));
  section("Open questions", r.questions.map(line));
  section("Ideas", r.ideas.map(line));
  section("Flags", r.flags.map(line));
  section("Drawings", r.drawings.map((d) => `- ${d.title} (v${d.version})`));
  if (r.app) section("Built app", [`- Live: ${r.app.url}`, ...r.app.versions.map((v) => `- v${v.n}: ${v.url}${v.change ? ` (${v.change})` : ""}`)]);
  return out.join("\n");
}

const SYSTEM = "You summarise a team meeting for someone who missed it. Reply with two to four plain sentences: " +
  "what was decided, what happens next and what is still open. No headings, no lists, no preamble.";

/** Recaps with a summary cached per room version; the recap still comes back (without one) if the model fails. */
export function createRecapper(get: (roomId: string) => RoomState | undefined, run?: RunModel, now: () => number = Date.now) {
  const cache = new Map<string, { version: number; summary?: Promise<string | undefined> }>();
  return async (roomId: string): Promise<Recap | undefined> => {
    const room = get(roomId);
    if (!room) return undefined;
    const recap = buildRecap(room, now);
    let hit = cache.get(roomId);
    if (!hit || hit.version !== room.version) {
      const prompt = toMarkdown(recap) + "\n\n## Transcript (last lines)\n" +
        room.transcript.filter((u) => !u.ignored).slice(-80).map((u) => `${u.speakerName}: ${u.text}`).join("\n");
      const summary = run?.({ system: SYSTEM, prompt, timeoutMs: 60_000, roomId })
        .then((t) => t.trim().slice(0, 1200) || undefined, () => undefined);
      cache.set(roomId, (hit = { version: room.version, summary }));
    }
    const summary = await hit.summary;
    return summary ? { ...recap, summary } : recap;
  };
}
