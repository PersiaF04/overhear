// After the meeting (#121, docs/recap.md): a deterministic recap of a room, plus an optional model-written summary.
import type { Note, Recap, RoomState } from "../../src/shared/contract.ts";
import type { RunModel } from "../ports.ts";
import { engineFor } from "../engine.ts";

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

/** A bare link: balanced (parens) stay in it; trailing punctuation and an unmatched ")" stay out. */
const LINK = /(https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?]|\([^\s<>()]*\)))/;
/** Room text is literal: "Support List<T>" must not turn into HTML or emphasis. Links become <autolinks>, which Markdown never reads as emphasis. */
export const esc = (t: string) => t.split(LINK).map((part, i) => i % 2 ? `<${part}>` : escText(part, i === 0)).join("");
const escText = (t: string, start: boolean) => start ? escMarks(t).replace(/^(\s*)(\d+)([.)])/, "$1$2\\$3").replace(/^(\s*)([-+=])/, "$1\\$2") : escMarks(t);
const escMarks = (t: string) => t.replace(/[\\`*_[\]<>&#|~]/g, (c) => c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : `\\${c}`);
const line = (n: Note) => `- ${n.priority && n.priority !== "normal" ? `**${n.priority}** ` : ""}${esc(n.text)}${n.by ? ` (${esc(n.by)})` : ""}`;

/** Laptop-hosted apps have /apps/... paths; make them full links so a pasted recap still works. */
export function withOrigin(r: Recap, origin: string): Recap {
  const abs = (u: string) => u.startsWith("/") ? origin.replace(/\/$/, "") + u : u;
  return r.app ? { ...r, app: { url: abs(r.app.url), versions: r.app.versions.map((v) => ({ ...v, url: abs(v.url) })) } } : r;
}

export function toMarkdown(r: Recap): string {
  const out = [`# ${esc(r.title)}`, "", `${r.date} · ${r.people.map(esc).join(", ") || "no one joined"}`, ""];
  if (r.summary) out.push(esc(r.summary), ""); // #231: a lean summary quotes the notes, so it is literal like them
  const section = (title: string, rows: string[]) => { if (rows.length) out.push(`## ${title}`, "", ...rows, ""); };
  section("Decisions", r.decisions.map(line));
  section("Todos", r.todos.map((n) => line(n) + (n.exported?.github ? ` → ${n.exported.github}` : "")));
  section("Open questions", r.questions.map(line));
  section("Ideas", r.ideas.map(line));
  section("Flags", r.flags.map(line));
  section("Drawings", r.drawings.map((d) => `- ${esc(d.title)} (v${d.version})`));
  if (r.app) section("Built app", [`- Live: ${r.app.url}`, ...r.app.versions.map((v) => `- v${v.n}: ${v.url}${v.change ? ` (${esc(v.change)})` : ""}`)]);
  return out.join("\n");
}

/** Lean mode (#231): the summary from the recap's top decisions, todos and questions, with no model call. */
export function templateSummary(r: Recap): string | undefined {
  const top = (ns: Note[]) => ns.slice(0, 3).map((n) => n.text.trim().replace(/[.;\s]+$/, "")).join("; ");
  const parts: Array<[string, Note[]]> = [["Decided", r.decisions], ["Next", r.todos], ["Still open", r.questions]];
  const end = (t: string) => /[?!]$/.test(t) ? t : `${t}.`; // "who demos?" needs no full stop
  return parts.filter(([, ns]) => ns.length).map(([label, ns]) => end(`${label}: ${top(ns)}`)).join(" ") || undefined;
}

const SYSTEM = "You summarise a team meeting for someone who missed it. Reply with two to four plain sentences: " +
  "what was decided, what happens next and what is still open. No headings, no lists, no preamble.";

/** Recaps with a summary cached per room version; the recap still comes back (without one) if the model fails.
 * At most one summary runs per room: while it runs, newer versions reuse it, so edits can't queue model calls. */
export function createRecapper(get: (roomId: string) => RoomState | undefined, run?: RunModel, now: () => number = Date.now) {
  // stale: the run was refused before reaching the model (the server's daily cap, #118), so the next ask tries again.
  const cache = new Map<string, { version: number; running: boolean; stale?: boolean; summary?: Promise<string | undefined> }>();
  return async (roomId: string): Promise<Recap | undefined> => {
    const room = get(roomId);
    if (!room) return undefined;
    const recap = buildRecap(room, now);
    if (engineFor(room) === "lean") { const summary = templateSummary(recap); return summary ? { ...recap, summary } : recap; }
    let hit = cache.get(roomId);
    if (!hit || ((hit.stale || hit.version !== room.version) && !hit.running)) {
      const prompt = toMarkdown(recap) + "\n\n## Transcript (last lines)\n" +
        room.transcript.filter((u) => !u.ignored).slice(-80).map((u) => `${u.speakerName}: ${u.text}`).join("\n");
      const next: NonNullable<typeof hit> = { version: room.version, running: false };
      const summary = run?.({ system: SYSTEM, prompt, timeoutMs: 60_000, roomId, purpose: "recap" })
        .then((t) => t.trim().slice(0, 1200) || undefined, (e) => { if ((e as { unrun?: boolean })?.unrun) next.stale = true; return undefined; });
      Object.assign(next, { version: room.version, running: !!summary, summary }); // after run(): charging the run bumps the version
      void summary?.finally(() => { next.running = false; });
      cache.set(roomId, (hit = next));
    }
    const summary = await hit.summary;
    return summary ? { ...recap, summary } : recap;
  };
}
