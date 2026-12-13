// Built apps survive a restart (#94): /apps/:room/ and every /apps/:room/v/:n/ link keep working.
// data/apps/<room>/<hash>.html holds each page by its content (never overwritten with anything else), and index.json says
// which page is live (what /apps/:room/ serves), which is the latest code, and the versions in order. Writing index.json is
// the one commit point, so a room's live page, code and history on disk always change together or not at all (#135).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { injectKit } from "../build/kit.ts";

export interface AppFiles {
  apps: Map<string, string>;
  built: Map<string, string>;
  history: Map<string, string[]>;
  /** Runs `fn` with the room's saves held back, then saves the room once; if either fails, every map is put back. */
  atomic?: Atomic;
  /** #119: forgets a deleted room's app, in memory and on disk; a publish still in flight for it then saves nothing. */
  remove?: (roomId: string) => void;
}
export type Atomic = <T>(roomId: string, fn: () => Promise<T>) => Promise<T>;

const safe = (roomId: string) => roomId.replace(/[^A-Za-z0-9_-]/g, "");
const atomicWrite = (file: string, text: string) => { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); };
const pageName = (html: string) => `${createHash("sha256").update(html).digest("hex").slice(0, 20)}.html`;

/** Publishes one version all-or-nothing (#135): the page goes online first, then the version and code are kept.
 * With saved apps, `atomic` writes all three to disk in one step after that, so a failure anywhere leaves
 * the live page, code and history at the previous version, in memory and on disk. */
export function publish(roomId: string, html: string, { built, history, deploy, keep = true, atomic = (_id, fn) => fn() }: {
  built?: Map<string, string>; history: Map<string, string[]>; deploy: (roomId: string, html: string) => Promise<string>; keep?: boolean; atomic?: Atomic;
}): Promise<string> {
  return atomic(roomId, async () => {
    const url = await deploy(roomId, html);
    history.set(roomId, [...(keep ? history.get(roomId) ?? [] : []), html]);
    built?.set(roomId, html);
    return url;
  });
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
  const apps = new Map<string, string>(), built = new Map<string, string>(), history = new Map<string, string[]>();
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* nothing saved yet */ }
  for (const roomId of names) {
    const d = join(dir, roomId);
    try {
      const idx = JSON.parse(readFileSync(join(d, "index.json"), "utf8")) as { live?: string; built?: string; pages?: string[]; versions?: number };
      // First layout (#124): live.html, built.html, v<n>.html and { versions: n }; read as is, rewritten on the next save.
      if (typeof idx.versions === "number") Object.assign(idx, { live: "live.html", built: "built.html", pages: Array.from({ length: idx.versions }, (_, i) => `v${i + 1}.html`) });
      // Each page loads on its own: one unreadable file doesn't hide the room's other pages.
      const page = (name: string) => {
        try {
          if (!/^([0-9a-f]+|live|built|v\d+)\.html$/.test(name)) throw new Error(`bad page name ${name}`);
          return readFileSync(join(d, name), "utf8");
        } catch (e) { if (typeof idx.versions !== "number" || /^v/.test(name)) log(`apps: ${roomId}: couldn't read ${name} (${(e as Error).message})`); }
      };
      const live = idx.live && page(idx.live), code = idx.built && page(idx.built);
      if (live !== undefined) apps.set(roomId, live);
      if (code !== undefined) built.set(roomId, code);
      if (idx.pages?.length) history.set(roomId, idx.pages.map((n) => page(n) ?? ""));
    } catch (e) { log(`apps: skipped ${roomId} (${(e as Error).message})`); }
  }
  type Room = { live?: string; code?: string; pages?: string[] };
  const now = (id: string): Room => ({ live: apps.get(id), code: built.get(id), pages: history.get(id) });
  /** Writes the room's pages (each under its own content hash), then index.json: the one commit point. */
  const save = (roomId: string, r: Room) => {
    const d = join(dir, safe(roomId)); mkdirSync(d, { recursive: true });
    const put = (html: string) => { const f = pageName(html); if (!existsSync(join(d, f))) atomicWrite(join(d, f), html); return f; };
    atomicWrite(join(d, "index.json"), JSON.stringify({ live: r.live === undefined ? undefined : put(r.live),
      built: r.code === undefined ? undefined : put(r.code), pages: (r.pages ?? []).map(put) }));
  };
  const saveOrThrow = (roomId: string, r: Room) => { try { save(roomId, r); } catch (e) { throw new Error(`couldn't save the app (${(e as Error).message})`); } };
  const held = new Set<string>(), gone = new Set<string>();
  const raws: { set: (id: string, v: never) => unknown; delete: (id: string) => boolean }[] = [];
  // The maps only take a value once it's saved; a failed save throws and keeps the old value, so nothing goes live unsaved.
  const through = <V>(m: Map<string, V>, field: keyof Room) => {
    const set = m.set.bind(m), del = m.delete.bind(m);
    raws.push({ set, delete: del });
    m.set = (id, v) => { if (!held.has(id)) saveOrThrow(id, { ...now(id), [field]: v }); return set(id, v); };
    m.delete = (id) => { if (!held.has(id) && m.has(id)) saveOrThrow(id, { ...now(id), [field]: undefined }); return del(id); };
  };
  through(apps, "live"); through(built, "code"); through(history, "pages");
  const atomic: Atomic = async (roomId, fn) => {
    const before = now(roomId);
    held.add(roomId);
    try {
      const out = await fn();
      if (gone.has(roomId)) throw new Error("the room was deleted");
      saveOrThrow(roomId, now(roomId));
      return out;
    } catch (e) {
      [before.live, before.code, before.pages].forEach((v, i) => v === undefined || gone.has(roomId) ? raws[i].delete(roomId) : raws[i].set(roomId, v as never));
      throw e;
    } finally { held.delete(roomId); gone.delete(roomId); }
  };
  const remove = (roomId: string) => {
    const d = safe(roomId);
    if (d) rmSync(join(dir, d), { recursive: true, force: true }); // first: if the disk refuses, nothing else changed
    for (const r of raws) r.delete(roomId); // not the saving delete, which would write an index again
    if (held.has(roomId)) gone.add(roomId);
  };
  return { apps, built, history, atomic, remove };
}
