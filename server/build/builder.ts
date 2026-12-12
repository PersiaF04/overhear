// "Build it": brief -> one model call for a single-file app -> deploy -> live URL on the room.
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

export interface BuilderDeps {
  rooms: Pick<RoomOps, "get"> & { setBuild(roomId: string, patch: Partial<BuildState>): void };
  run: RunModel;
  deploy: Deploy;
  /** The last built index.html per room, kept for "Save to GitHub". */
  built?: Map<string, string>;
  now?: () => number;
}

export function createBuilder({ rooms, run, deploy, built, now = Date.now }: BuilderDeps) {
  return async function build(roomId: string): Promise<void> {
    const room = rooms.get(roomId);
    if (!room) return;
    const n = room.proposals.filter((p) => p.status === "approved").length;
    rooms.setBuild(roomId, {
      status: "building", step: `Writing the app from ${n} approved design${n === 1 ? "" : "s"}`,
      brief: undefined, startedAt: now(), url: undefined, error: undefined, repo: undefined, repoError: undefined,
    });
    try {
      const brief = makeBrief(room);
      rooms.setBuild(roomId, { brief });
      const html = extractHtml(await run({ system: BUILD_SYSTEM, prompt: brief, timeoutMs: BUILD_TIMEOUT_MS }));
      built?.set(roomId, html);
      rooms.setBuild(roomId, { status: "deploying", step: "Deploying to Vercel" });
      const url = await deploy(roomId, html);
      rooms.setBuild(roomId, { status: "live", step: "Live", url });
    } catch (e) {
      rooms.setBuild(roomId, { status: "failed", step: undefined, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  };
}
