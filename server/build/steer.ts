// Steering the build: "Change something…" while it is written (restart with the change) or once live (quick update).
import { randomUUID } from "node:crypto";
import type { BuildChange, BuildState, RoomState } from "../../src/shared/contract.ts";
import type { RunModel } from "../ports.ts";
import type { Deploy } from "./deploy.ts";
import { ONESHOT_RULES } from "./kit.ts";
import { publish, type Atomic } from "../persist/apps.ts";
import { BUILD_TIMEOUT_MS, PHONE_READY, describeProgress, extractHtml, type BuildOptions } from "./builder.ts";
import { RoomError } from "../room.ts";
import { addressedTo } from "../../src/shared/contract.ts";

export const EDIT_SYSTEM = "You change an existing single-file web app. Output ONLY the complete updated index.html " +
  "(inline CSS and JS). Apply the requested change and keep everything else the same, including working on phones. " + PHONE_READY;

/** "Engineer, make it dark" → "make it dark": what a line addressed to the Engineer asks the builder for (#212).
 * "Helper, …" never reaches the build: Helper only draws. */
export function voiceChange(text: string): string | undefined {
  if (addressedTo(text)?.role !== "engineer") return undefined;
  const rest = text.replace(/^\s*(?:hey[\s,]+)?[a-z'’]+[\s,:;.!-]*/i, "").trim();
  return rest.length >= 2 ? rest : undefined;
}

export interface SteerDeps {
  rooms: { get(roomId: string): RoomState | undefined; setBuild(roomId: string, patch: Partial<BuildState>): void };
  run: RunModel;
  deploy: Deploy;
  build: (roomId: string, opts?: BuildOptions) => Promise<void>;
  built: Map<string, string>;
  jobs: Map<string, Promise<void>>;
  history: Map<string, string[]>;
  /** The half-written page per room, served at GET /build/preview: changes stream into it like the first build. */
  previews?: Map<string, string>;
  now?: () => number;
  /** Link to one exact version (laptop hosting: /apps/:room/v/:n/); default: the deploy URL. */
  versionUrl?: (roomId: string, n: number, url: string) => string;
  atomic?: Atomic;
}

export function createSteer({ rooms, run, deploy, build, built, jobs, history, previews = new Map(), atomic, now = Date.now, versionUrl = (_r: string, _n: number, u: string) => u }: SteerDeps) {
  /** The change being written right now per room, so a newer change can take over and include it. */
  const editing = new Map<string, { ac: AbortController; texts: string[] }>();
  const room = (id: string) => { const r = rooms.get(id); if (!r) throw new RoomError(404, "room not found"); return r; };
  const person = (r: RoomState, pid: string) => {
    const p = r.participants.find((x) => x.id === pid);
    if (!p) throw new RoomError(403, "join the room first");
    return p;
  };
  const host = (r: RoomState, pid: string) => { if (r.hostId !== pid) throw new RoomError(403, "only the host can do that"); };
  const mark = (roomId: string, cid: string, status: BuildChange["status"]) =>
    rooms.setBuild(roomId, { changes: (room(roomId).build.changes ?? []).map((c) => c.id === cid ? { ...c, status } : c) });

  /** Same edit path as the first build, but starts from the live page and streams the edit into the preview. */
  async function update(roomId: string, texts: string[]): Promise<void> {
    const html = built.get(roomId);
    if (!html) return build(roomId, { changes: texts });
    const ac = new AbortController();
    editing.set(roomId, { ac, texts });
    const what = texts.join("; ");
    rooms.setBuild(roomId, { status: "building", stage: "writing", step: `Changing: ${what}`, error: undefined });
    let rev = room(roomId).build.previewRev ?? 0; let last = 0;
    const onText = (soFar: string) => {
      const t = now();
      if (ac.signal.aborted || t - last < 1000) return;
      last = t;
      const start = soFar.search(/<!doctype html|<html/i);
      if (start < 0) return;
      previews.set(roomId, soFar.slice(start));
      rooms.setBuild(roomId, { previewRev: ++rev, step: `${describeProgress(soFar)} · ${what}` });
    };
    try {
      const text = await run({ system: room(roomId).build.mode === "oneshot" ? `${EDIT_SYSTEM}\n\n${ONESHOT_RULES}` : EDIT_SYSTEM, timeoutMs: BUILD_TIMEOUT_MS,
        prompt: `Changes requested:\n${texts.map((t) => `- ${t}`).join("\n")}\n\nCurrent index.html:\n${html}`, onText, signal: ac.signal, roomId, purpose: "edit" });
      if (ac.signal.aborted) return;
      editing.delete(roomId);
      const out = extractHtml(text);
      previews.set(roomId, out);
      rooms.setBuild(roomId, { status: "deploying", stage: "publishing", step: "Putting your change online", previewRev: ++rev });
      const url = await publish(roomId, out, { built, history, deploy, atomic });
      const versions = room(roomId).build.versions ?? [];
      rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", url,
        versions: [...versions, { n: versions.length + 1, url: versionUrl(roomId, versions.length + 1, url), at: now(), change: what }] });
    } catch (e) {
      if (ac.signal.aborted) return; // a newer change took over and includes this one
      editing.delete(roomId);
      previews.set(roomId, html); // the live page is unchanged, so the preview goes back to it (no half-written edit)
      rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", previewRev: ++rev, error: `That change didn't work: ${String((e as Error)?.message ?? e).slice(0, 150)}` });
      throw e;
    }
  }

  /** Marks every change still "applying" as applied or failed once the run that carries them settles. */
  const settleApplying = (roomId: string, ok: boolean) => rooms.setBuild(roomId, {
    changes: (room(roomId).build.changes ?? []).map((c) => c.status === "applying" ? { ...c, status: ok ? "applied" : "failed" } : c),
  });

  /** A run finished: unless a newer change has taken over (and will settle them all), its changes are applied. */
  const settled = (roomId: string) => { if (!editing.has(roomId)) settleApplying(roomId, true); };

  function apply(roomId: string, change: BuildChange): void {
    const b = room(roomId).build;
    mark(roomId, change.id, "applying");
    if (b.status === "building" && (b.stage === "reading" || b.stage === "writing") && !b.versions?.length) {
      // Still writing the first version: start again with every change asked for so far.
      const all = (room(roomId).build.changes ?? []).filter((c) => c.status === "applying" || c.status === "applied").map((c) => c.text);
      void build(roomId, { changes: all }).then(() => {
        const st = room(roomId).build.status;
        if (st !== "live" && st !== "failed") return; // superseded by a newer change; that run settles them all
        rooms.setBuild(roomId, { changes: (room(roomId).build.changes ?? []).map((c) => c.status === "applying" ? { ...c, status: st === "live" ? "applied" : "failed" } : c) });
      });
      return;
    }
    // A change is being written: stop it and write both together, so steering mid-change is instant.
    const current = editing.get(roomId);
    if (current && room(roomId).build.stage === "writing") {
      current.ac.abort();
      editing.delete(roomId);
      const job = update(roomId, [...current.texts, change.text]).then(() => settled(roomId), () => settleApplying(roomId, false));
      jobs.set(roomId, job);
      return;
    }
    // Otherwise wait for whatever is running, then update the live page.
    const job = (jobs.get(roomId) ?? Promise.resolve()).catch(() => {})
      .then(() => update(roomId, [change.text]))
      .then(() => settled(roomId), () => settleApplying(roomId, false));
    jobs.set(roomId, job);
  }

  return {
    change(roomId: string, participantId: string, text: string): BuildChange {
      const r = room(roomId); const p = person(r, participantId);
      const t = text.trim().slice(0, 300);
      if (!t) throw new RoomError(400, "say what to change");
      if (r.build.status === "idle") throw new RoomError(409, "build the app first");
      const c: BuildChange = { id: randomUUID(), by: p.name, text: t, at: now(), status: r.hostId === participantId ? "queued" : "suggested" };
      rooms.setBuild(roomId, { changes: [...r.build.changes ?? [], c] });
      if (c.status === "queued") apply(roomId, c);
      return c;
    },
    /** Puts the previous version back online as a new version, so nothing is lost. */
    undo(roomId: string, participantId: string): void {
      const r = room(roomId); host(r, participantId);
      const pages = history.get(roomId) ?? [];
      const versions = r.build.versions ?? [];
      if (r.build.status !== "live" || versions.length < 2 || pages.length < 2) throw new RoomError(409, "nothing to undo yet");
      const back = pages[pages.length - 2]; const to = versions[versions.length - 2].n;
      if (!back) throw new RoomError(409, `version ${to} couldn't be loaded`); // its saved file was unreadable at startup
      const job = (jobs.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
        rooms.setBuild(roomId, { status: "deploying", stage: "publishing", step: `Going back to version ${to}` });
        try {
          const url = await publish(roomId, back, { built, history, deploy, atomic });
          const vs = room(roomId).build.versions ?? [];
          rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", url, versions: [...vs, { n: vs.length + 1, url: versionUrl(roomId, vs.length + 1, url), at: now(), change: `Back to version ${to}` }] });
        } catch (e) {
          rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", error: `Couldn't go back: ${String((e as Error)?.message ?? e).slice(0, 150)}` });
        }
      });
      jobs.set(roomId, job);
    },
    decide(roomId: string, changeId: string, participantId: string, decision: "apply" | "reject"): void {
      const r = room(roomId); host(r, participantId);
      const c = r.build.changes?.find((x) => x.id === changeId);
      if (!c) throw new RoomError(404, "change not found");
      if (c.status !== "suggested") throw new RoomError(409, `change is ${c.status}`);
      if (decision === "reject") return mark(roomId, c.id, "rejected");
      apply(roomId, c);
    },
  };
}
export type Steer = ReturnType<typeof createSteer>;
