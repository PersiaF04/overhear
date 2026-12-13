// Built apps survive a restart (#94): /apps/:room/ and every /apps/:room/v/:n/ link keep working.
// data/apps/<room>/live.html (what /apps/:room/ serves), built.html (the latest code), v<n>.html (each version) and index.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
function writeThrough<V>(initial: [string, V][], write: (roomId: string, v: V) => void, remove: (roomId: string) => void): Map<string, V> {
  const m = new Map(initial);
  const set = m.set.bind(m), del = m.delete.bind(m);
  m.set = (roomId, v) => {
    try { write(roomId, v); } catch (e) { throw new Error(`couldn't save the app (${(e as Error).message})`); }
    return set(roomId, v);
  };
  m.delete = (roomId) => { remove(roomId); return del(roomId); };
  return m;
}

/** Publishes one version all-or-nothing (#135): history and code are saved first and the page goes live last.
 * If any step throws, the steps before it are put back, so the live page, code and history all stay at the previous version. */
export async function publish(roomId: string, html: string, { built, history, deploy, keep = true }: {
  built?: Map<string, string>; history: Map<string, string[]>; deploy: (roomId: string, html: string) => Promise<string>; keep?: boolean;
}): Promise<string> {
  const oldPages = history.get(roomId), oldCode = built?.get(roomId);
  const undo: (() => unknown)[] = [];
  try {
    history.set(roomId, [...(keep ? oldPages ?? [] : []), html]);
    undo.push(() => oldPages ? history.set(roomId, oldPages) : history.delete(roomId));
    if (built) {
      built.set(roomId, html);
      undo.push(() => oldCode !== undefined ? built.set(roomId, oldCode) : built.delete(roomId));
    }
    return await deploy(roomId, html);
  } catch (e) {
    for (const u of undo.reverse()) { try { u(); } catch { /* the original error is the one to report */ } }
    throw e;
  }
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
    apps: writeThrough(apps, (id, html) => atomic(join(room(id), "live.html"), html), (id) => rmSync(join(room(id), "live.html"), { force: true })),
    built: writeThrough(built, (id, html) => atomic(join(room(id), "built.html"), html), (id) => rmSync(join(room(id), "built.html"), { force: true })),
    // Version files first, then index.json, so the index never points at a file that isn't there.
    history: writeThrough(history, (id, pages) => {
      const d = room(id);
      pages.forEach((html, i) => atomic(join(d, `v${i + 1}.html`), html));
      atomic(join(d, "index.json"), JSON.stringify({ versions: pages.length }));
    }, (id) => atomic(join(room(id), "index.json"), JSON.stringify({ versions: 0 }))),
  };
}
