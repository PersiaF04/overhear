// Turns a room's notes and approved designs into a plain markdown brief for the app builder.
import type { Note, NoteKind, Proposal, RoomState, SkeletonElement } from "../../src/shared/contract.ts";
import { repoContext } from "../repo/context.ts";

const labelOf = (e: SkeletonElement): string => String(e.label?.text ?? e.text ?? "").replace(/\s+/g, " ").trim();
const isLink = (e: SkeletonElement) => e.type === "arrow" || e.type === "line";

/** Labelled shapes top-to-bottom, left-to-right (rows within 20 px), then arrows as "A -> B". */
export function describeElements(elements: SkeletonElement[]): string[] {
  const byId = new Map(elements.filter((e) => e.id).map((e) => [e.id!, e]));
  const boxes = elements.filter((e) => !isLink(e) && labelOf(e))
    .sort((a, b) => (Math.abs(a.y - b.y) > 20 ? a.y - b.y : a.x - b.x));
  const lines = boxes.map((e) => {
    const size = e.width && e.height ? ` ${Math.round(e.width)}x${Math.round(e.height)}` : "";
    return `- ${e.type} "${labelOf(e)}" at (${Math.round(e.x)}, ${Math.round(e.y)})${size}`;
  });
  for (const e of elements.filter(isLink)) {
    const from = e.start?.id ? byId.get(e.start.id) : undefined;
    const to = e.end?.id ? byId.get(e.end.id) : undefined;
    if (!from || !to) continue;
    const via = labelOf(e) ? ` (${labelOf(e)})` : "";
    lines.push(`- arrow "${labelOf(from) || from.id}" -> "${labelOf(to) || to.id}"${via}`);
  }
  return lines;
}

function section(title: string, notes: Note[], kind: NoteKind): string[] {
  const items = notes.filter((n) => n.kind === kind);
  return items.length ? [`## ${title}`, ...items.map((n) => `- ${n.text}`), ""] : [];
}

function design(p: Proposal): string[] {
  return [`### ${p.title} (${p.kind})`, p.summary, "", ...describeElements(p.elements), ""];
}

/** The latest lines people said (not muted, not agents), so a build matches the talk even before notes or designs exist. */
function said(room: RoomState): string[] {
  const people = new Set(room.participants.map((p) => p.id));
  const lines = room.transcript.filter((u) => !u.ignored && people.has(u.speakerId)).slice(-30);
  return lines.length ? ["## What the team said (most recent last)", ...lines.map((u) => `- ${u.speakerName}: ${u.text.replace(/\s+/g, " ").trim()}`), ""] : [];
}

/** #93: approved proposals as they stand now: each drawing's current version (older versions stay in the
 * approval history but are left out) plus approved proposals that drew nothing. */
export function currentDesigns<P extends { id: string; status: string; elements?: unknown[] }>(room: { proposals: P[]; drawings?: { proposalId: string }[] }): P[] {
  const approved = room.proposals.filter((p) => p.status === "approved");
  if (!room.drawings) return approved; // older rooms: no drawings to go by
  const live = new Set(room.drawings.map((d) => d.proposalId));
  return approved.filter((p) => live.has(p.id) || !p.elements?.length);
}

export function makeBrief(room: RoomState): string {
  const idea = room.notes.find((n) => n.kind === "idea")?.text ?? room.title;
  const approved = currentDesigns(room);
  return [
    `# ${room.title}`, "", `Product idea: ${idea.replace(/\s+/g, " ").trim()}`, "",
    ...section("Decisions", room.notes, "decision"),
    ...section("Ideas", room.notes, "idea"),
    ...section("To do", room.notes, "todo"),
    `## Approved designs (${approved.length})`, "",
    ...approved.flatMap(design),
    ...said(room),
    ...(room.repo?.status === "ready" ? ["## Existing repo (context only: build a new app, don't assume its code is present)", ...repoContext(room.repo), ""] : []),
  ].join("\n").trimEnd() + "\n";
}
