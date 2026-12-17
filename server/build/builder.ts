// "Build it": reading -> writing (streamed preview) -> checking -> publishing -> live URL on the room.
import type { BuildState } from "../../src/shared/contract.ts";
import type { RoomOps, RunModel } from "../ports.ts";
import type { Deploy } from "./deploy.ts";
import { currentDesigns, makeBrief } from "./brief.ts";
import { ONESHOT_RULES } from "./kit.ts";
import { publish, type Atomic } from "../persist/apps.ts";
import type { BuildMode } from "../../src/shared/contract.ts";

/** People open built apps on their phones from the QR code: every build and change must work there. */
export const PHONE_READY = "It MUST work on a phone (people open it from a QR code) as well as on a laptop: mobile-first, " +
  "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">, fluid layout that fits 360px wide with no sideways scrolling, " +
  "columns that stack on small screens, tap targets at least 44px, text at least 16px, and no hover-only controls.";

export const BUILD_SYSTEM = "You build a polished single-file web app prototype. Output ONLY a complete index.html " +
  "(inline CSS and JS, no external requests except Google Fonts allowed). Follow the approved wireframe layout exactly, " +
  "with realistic sample data and working interactions (tabs, buttons, lists) in plain JS; it must look like a real product, not a wireframe. " + PHONE_READY;

export const BUILD_TIMEOUT_MS = 120_000;

/** Strips markdown fences and anything around the document; throws if there is no <html. */
export function extractHtml(text: string): string {
  const fenced = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.search(/<!doctype html|<html/i);
  if (start < 0) throw new Error("model did not return an HTML page");
  const end = body.toLowerCase().lastIndexOf("</html>");
  return withViewport(end > start ? body.slice(start, end + 7) : body.slice(start));
}

const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
/** Without this tag phones render the page zoomed out at desktop width: add it if the model forgot. */
export function withViewport(html: string): string {
  if (/<meta[^>]+name=["']?viewport/i.test(html)) return html;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + VIEWPORT + html.slice(head.index + head[0].length);
  const top = /<html[^>]*>/i.exec(html);
  return top ? html.slice(0, top.index + top[0].length) + `<head>${VIEWPORT}</head>` + html.slice(top.index + top[0].length) : VIEWPORT + html;
}

const PART_WORDS: Record<string, string> = {
  header: "the top bar", nav: "the menu", footer: "the footer", form: "a form", table: "a table",
  ul: "a list", ol: "a list", dialog: "a pop-up", aside: "a side panel", style: "the look and colours", script: "the buttons' behaviour",
};

/** A plain-words line about what the half-written page is adding now, e.g. "Adding the "Search" button". */
export function describeProgress(html: string): string {
  const tail = html.slice(-1500);
  let best: { at: number; words: string } | undefined;
  for (const m of tail.matchAll(/<(h[1-3]|button|header|nav|footer|form|table|ul|ol|dialog|aside|style|script)\b[^>]*>\s*([^<]{2,40})?/gi)) {
    const tag = m[1].toLowerCase(); const text = m[2]?.trim().replace(/\s+/g, " ");
    const words = tag === "button" ? (text ? `the "${text}" button` : "a button")
      : /^h[1-3]$/.test(tag) ? (text ? `"${text}"` : "a heading") : PART_WORDS[tag];
    best = { at: m.index ?? 0, words };
  }
  return best ? `Adding ${best.words}` : "Laying out the page";
}

/** Titles of approved designs and the decisions noted so far: what the build reads from. */
export function buildInputs(room: { proposals: { id: string; status: string; title: string; elements?: unknown[] }[]; drawings?: { proposalId: string }[]; notes: { kind: string; text: string }[] }): string[] {
  const designs = currentDesigns(room).map((p) => p.title);
  const decisions = room.notes.filter((n) => n.kind === "decision").map((n) => n.text.length > 60 ? n.text.slice(0, 57) + "…" : n.text);
  return [...designs, ...decisions].slice(0, 12);
}

const PREVIEW_EVERY_MS = 1000;

export interface BuilderDeps {
  rooms: Pick<RoomOps, "get"> & { setBuild(roomId: string, patch: Partial<BuildState>): void };
  run: RunModel;
  deploy: Deploy;
  /** The last built index.html per room, kept for "Save to GitHub". */
  built?: Map<string, string>;
  /** The half-written page per room, served at GET /build/preview while it is written. */
  previews?: Map<string, string>;
  /** Shared with steer.ts: the running build's abort switch, its promise, and every live version's page. */
  running?: Map<string, AbortController>;
  jobs?: Map<string, Promise<void>>;
  history?: Map<string, string[]>;
  /** Saves a publish in one step (laptop hosting with saved apps, #135). */
  atomic?: Atomic;
  now?: () => number;
  /** Link to one exact version (laptop hosting: /apps/:room/v/:n/); default: the deploy URL. */
  versionUrl?: (roomId: string, n: number, url: string) => string;
}

export interface BuildOptions {
  /** Changes the team asked for; set when a change restarts the build. Keeps the change and version history. */
  changes?: string[];
  /** "oneshot": the page gets a saved, shared data backend (docs/one-shot.md). Changes keep the room's mode. */
  mode?: BuildMode;
  /** #215: a recorded page (the replay demo's build card), published as it is with no model call. */
  recorded?: string;
}

export function changesBlock(changes: string[]): string {
  return changes.length ? `\n\nThe team also asked for these changes; apply all of them:\n${changes.map((c) => `- ${c}`).join("\n")}` : "";
}

export function createBuilder({ rooms, run, deploy, built, previews = new Map(), running = new Map(), jobs = new Map(), history = new Map(), atomic, now = Date.now, versionUrl = (_r: string, _n: number, u: string) => u }: BuilderDeps) {
  return function build(roomId: string, opts: BuildOptions = {}): Promise<void> {
    running.get(roomId)?.abort();
    const ac = new AbortController();
    running.set(roomId, ac);
    const job = buildOnce(roomId, opts, ac).finally(() => { if (running.get(roomId) === ac) running.delete(roomId); });
    jobs.set(roomId, job);
    return job;
  };

  async function buildOnce(roomId: string, opts: BuildOptions, ac: AbortController): Promise<void> {
    const room = rooms.get(roomId);
    if (!room) return;
    const keep = !!opts.changes;
    const mode: BuildMode = opts.mode ?? (keep ? room.build.mode ?? "page" : "page");
    const inputs = buildInputs(room);
    rooms.setBuild(roomId, {
      status: "building", mode, ...(keep ? {} : { data: undefined }), stage: "reading", step: `Reading ${inputs.length} approved idea${inputs.length === 1 ? "" : "s"}`, inputs,
      brief: undefined, startedAt: now(), url: undefined, error: undefined, repo: undefined, repoError: undefined,
      previewRev: 0, ...(keep ? {} : { versions: [], changes: [] }),
    });
    previews.delete(roomId);
    try {
      const brief = makeBrief(room) + changesBlock(opts.changes ?? []);
      rooms.setBuild(roomId, { brief, stage: "writing", step: "Laying out the page" });
      let rev = 0; let last = 0;
      const onText = (soFar: string) => {
        if (ac.signal.aborted) return;
        const t = now();
        if (t - last < PREVIEW_EVERY_MS) return;
        last = t;
        const start = soFar.search(/<!doctype html|<html/i);
        if (start < 0) return;
        previews.set(roomId, soFar.slice(start));
        rooms.setBuild(roomId, { previewRev: ++rev, step: describeProgress(soFar) });
      };
      const text = opts.recorded ?? await run({ system: mode === "oneshot" ? `${BUILD_SYSTEM}

${ONESHOT_RULES}` : BUILD_SYSTEM, prompt: brief, timeoutMs: BUILD_TIMEOUT_MS, onText, signal: ac.signal, roomId, purpose: "build" });
      if (ac.signal.aborted) return; // replaced by a newer run (a change restarted it)
      rooms.setBuild(roomId, { stage: "checking", step: "Making sure the page is complete" });
      const html = extractHtml(text);
      previews.set(roomId, html);
      rooms.setBuild(roomId, { status: "deploying", stage: "publishing", step: "Putting it online", previewRev: ++rev });
      const url = await publish(roomId, html, { built, history, deploy, keep, atomic });
      const old = keep ? rooms.get(roomId)!.build.versions ?? [] : [];
      rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", url,
        versions: [...old, { n: old.length + 1, url: versionUrl(roomId, old.length + 1, url), at: now(), ...(keep ? { change: opts.changes!.at(-1) } : {}) }] });
    } catch (e) {
      if (ac.signal.aborted) return; // a change restarted the build; the new run owns the state
      rooms.setBuild(roomId, { status: "failed", stage: undefined, step: undefined, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
}
