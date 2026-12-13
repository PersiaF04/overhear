// Built apps survive a restart (#94): /apps/:room/ and every /apps/:room/v/:n/ link keep working.
// data/apps/<room>/live.html (what /apps/:room/ serves), built.html (the latest code), v<n>.html (each version) and index.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { injectKit } from "../build/kit.ts";

export interface AppFiles {
  apps: Map<string, string>;
  built: Map<string, string>;
  history: Map<string, string[]>;
}

const safe = (roomId: string) => roomId.replace(/[^A-Za-z0-9_-]/g, "");
const atomic = (file: string, text: string) => { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); };

/** A map that writes each value to disk before it takes it (the builder only ever replaces values, never mutates them).
 * A failed write throws and keeps the old value, so the build or change fails visibly instead of going live unsaved. */
function writeThrough<V>(initial: [string, V][], write: (roomId: string, v: V) => void): Map<string, V> {
  const m = new Map(initial);
  const set = m.set.bind(m);
  m.set = (roomId, v) => {
    try { write(roomId, v); } catch (e) { throw new Error(`couldn't save the app (${(e as Error).message})`); }
    return set(roomId, v);
  };
  return m;
}

/** What /apps/:room/ and /apps/:room/v/:n/ serve. Laptop-hosted pages are kept without the one-shot kit,
 * which is added here with today's base URL, so a restart behind a new PUBLIC_URL still reaches the right data routes. */
export function appPages(a: Pick<AppFiles, "apps" | "history">, oneshot: (roomId: string) => boolean, base: (roomId: string) => string) {
  const kit = (roomId: string, html: string | undefined) => html && oneshot(roomId) ? injectKit(html, base(roomId)) : html;
  return {
    live: (roomId: string) => kit(roomId, a.apps.get(roomId)),
    version: (roomId: string, n: number) => kit(roomId, a.history.get(roomId)?.[n - 1]),
  };
}

/** Loads every saved app from `dir` and returns maps that keep it up to date. */
export function loadAppFiles(dir: string, log: (line: string) => void = console.warn): AppFiles {
  const room = (roomId: string) => { const d = join(dir, safe(roomId)); mkdirSync(d, { recursive: true }); return d; };
  const read = (d: string, name: string) => existsSync(join(d, name)) ? readFileSync(join(d, name), "utf8") : undefined;
  const apps: [string, string][] = [], built: [string, string][] = [], history: [string, string[]][] = [];
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* nothing saved yet */ }
  for (const roomId of names) {
    const d = join(dir, roomId);
    try {
      const live = read(d, "live.html"), code = read(d, "built.html");
      if (live !== undefined) apps.push([roomId, live]);
      if (code !== undefined) built.push([roomId, code]);
      const { versions = 0 } = JSON.parse(read(d, "index.json") ?? "{}") as { versions?: number };
      const pages = Array.from({ length: versions }, (_, i) => read(d, `v${i + 1}.html`));
      if (pages.length) history.push([roomId, pages.map((p) => p ?? "")]);
    } catch (e) { log(`apps: skipped ${roomId} (${(e as Error).message})`); }
  }
  return {
    apps: writeThrough(apps, (id, html) => atomic(join(room(id), "live.html"), html)),
    built: writeThrough(built, (id, html) => atomic(join(room(id), "built.html"), html)),
    // Version files first, then index.json, so the index never points at a file that isn't there.
    history: writeThrough(history, (id, pages) => {
      const d = room(id);
      pages.forEach((html, i) => atomic(join(d, `v${i + 1}.html`), html));
      atomic(join(d, "index.json"), JSON.stringify({ versions: pages.length }));
    }),
  };
}
