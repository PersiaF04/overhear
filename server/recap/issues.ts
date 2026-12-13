// Export a room's todos as GitHub issues with the room's own GitHub token (#121, docs/recap.md). REST, no gh.
import type { ExportedIssue, Note, RoomState } from "../../src/shared/contract.ts";
import { RoomError } from "../room.ts";

type ApiFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface IssueDeps {
  get(roomId: string): RoomState | undefined;
  token(roomId: string): string | undefined;
  setNoteExport(roomId: string, noteId: string, exported: NonNullable<Note["exported"]>): void;
  fetcher?: ApiFetch;
}

/** GitHub titles stay short; a longer todo keeps its full text at the top of the body. */
export const TITLE_MAX = 250;

/** Cuts by code point, so an emoji at the cut is never split in half. */
const short = (t: string) => { const cp = [...t]; return cp.length > TITLE_MAX ? `${cp.slice(0, TITLE_MAX - 1).join("")}…` : t; };

export function issueBody(n: Note, room: RoomState): string {
  return [short(n.text) !== n.text ? `${n.text}\n` : "", `From the Overhear meeting "${room.title}".`, "", n.by ? `Raised by: ${n.by}` : "", `Priority: ${n.priority ?? "normal"}`]
    .filter((l, i) => i === 1 || i === 2 || l).join("\n");
}

/** One issue per todo; a todo that already has an issue is returned as it is (created: false). */
export function createIssueExporter(deps: IssueDeps) {
  const fetcher = deps.fetcher ?? (fetch as unknown as ApiFetch);
  const busy = new Set<string>();
  return async (roomId: string, repo: string, todoIds?: string[]): Promise<ExportedIssue[]> => {
    const token = deps.token(roomId);
    if (!token) throw new RoomError(400, "Connect GitHub in Accounts first");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new RoomError(400, "repo must look like owner/name");
    if (busy.has(roomId)) throw new RoomError(409, "already exporting; wait for it to finish");
    busy.add(roomId);
    try {
      const ids = deps.get(roomId)!.notes.filter((n) => n.kind === "todo" && (!todoIds || todoIds.includes(n.id))).map((n) => n.id);
      const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "overhear", "content-type": "application/json" };
      const out: ExportedIssue[] = [];
      for (const id of ids) {
        // Re-read each time: someone may delete, re-file or edit a todo while earlier issues are being made.
        const room = deps.get(roomId), n = room?.notes.find((x) => x.id === id && x.kind === "todo");
        if (!room || !n) continue;
        if (n.exported?.github) { out.push({ noteId: n.id, url: n.exported.github, created: false }); continue; }
        const res = await fetcher(`https://api.github.com/repos/${repo}/issues`, {
          method: "POST", headers, body: JSON.stringify({ title: short(n.text), body: issueBody(n, room) }),
        });
        const data = (await res.json().catch(() => ({}))) as { message?: string; html_url?: string };
        if (!res.ok || !data.html_url) throw new RoomError(502, `GitHub said ${res.status}${data.message ? `: ${data.message}` : ""}`.slice(0, 200));
        deps.setNoteExport(roomId, n.id, { github: data.html_url });
        out.push({ noteId: n.id, url: data.html_url, created: true });
      }
      return out;
    } finally { busy.delete(roomId); }
  };
}
