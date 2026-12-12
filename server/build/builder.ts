// "Build it": reading -> writing (streamed preview) -> checking -> publishing -> live URL on the room.
import type { BuildState } from "../../src/shared/contract.ts";
import type { RoomOps, RunModel } from "../ports.ts";
import type { Deploy } from "./deploy.ts";
import { makeBrief } from "./brief.ts";

export const BUILD_SYSTEM = "You build a polished single-file web app prototype. Output ONLY a complete index.html " +
  "(inline CSS and JS, no external requests except Google Fonts allowed). Follow the approved wireframe layout exactly, " +
  "with realistic sample data and working interactions (tabs, buttons, lists) in plain JS; it must look like a real product, not a wireframe.";

export const BUILD_TIMEOUT_MS = 120_000;

/** Strips markdown fences and anything around the document; throws if there is no <html. */
export function extractHtml(text: string): string {
  const fenced = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.search(/<!doctype html|<html/i);
  if (start < 0) throw new Error("model did not return an HTML page");
  const end = body.toLowerCase().lastIndexOf("</html>");
  return end > start ? body.slice(start, end + 7) : body.slice(start);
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
export function buildInputs(room: { proposals: { status: string; title: string }[]; notes: { kind: string; text: string }[] }): string[] {
  const designs = room.proposals.filter((p) => p.status === "approved").map((p) => p.title);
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
  now?: () => number;
}

export function createBuilder({ rooms, run, deploy, built, previews = new Map(), now = Date.now }: BuilderDeps) {
  return async function build(roomId: string): Promise<void> {
    const room = rooms.get(roomId);
    if (!room) return;
    const inputs = buildInputs(room);
    rooms.setBuild(roomId, {
      status: "building", stage: "reading", step: `Reading ${inputs.length} approved idea${inputs.length === 1 ? "" : "s"}`, inputs,
      brief: undefined, startedAt: now(), url: undefined, error: undefined, repo: undefined, repoError: undefined,
      previewRev: 0, versions: [], changes: [],
    });
    previews.delete(roomId);
    try {
      const brief = makeBrief(room);
      rooms.setBuild(roomId, { brief, stage: "writing", step: "Laying out the page" });
      let rev = 0; let last = 0;
      const onText = (soFar: string) => {
        const t = now();
        if (t - last < PREVIEW_EVERY_MS) return;
        last = t;
        const start = soFar.search(/<!doctype html|<html/i);
        if (start < 0) return;
        previews.set(roomId, soFar.slice(start));
        rooms.setBuild(roomId, { previewRev: ++rev, step: describeProgress(soFar) });
      };
      const text = await run({ system: BUILD_SYSTEM, prompt: brief, timeoutMs: BUILD_TIMEOUT_MS, onText });
      rooms.setBuild(roomId, { stage: "checking", step: "Making sure the page is complete" });
      const html = extractHtml(text);
      built?.set(roomId, html);
      previews.set(roomId, html);
      rooms.setBuild(roomId, { status: "deploying", stage: "publishing", step: "Putting it online", previewRev: ++rev });
      const url = await deploy(roomId, html);
      rooms.setBuild(roomId, { status: "live", stage: undefined, step: "Live", url, versions: [{ n: 1, url, at: now() }] });
    } catch (e) {
      rooms.setBuild(roomId, { status: "failed", stage: undefined, step: undefined, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  };
}
