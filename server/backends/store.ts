// The built-in data provider behind the one-shot kit: per-app collections, saved as JSON on the Overhear server.
// Other providers (Vercel, Supabase: #52) implement the same DataBackend.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Item = { id: string; createdAt: number } & Record<string, unknown>;
export class DataError extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

export interface DataBackend {
  list(app: string, col: string): Item[];
  add(app: string, col: string, fields: Record<string, unknown>): Item;
  update(app: string, col: string, id: string, patch: Record<string, unknown>): Item;
  remove(app: string, col: string, id: string): void;
  /** Collections with item counts, for "What it saves". */
  summary(app: string): { collection: string; count: number }[];
  /** #119: deletes everything the app saved (its room was deleted). */
  drop(app: string): void;
  /** #119: every app with saved data and when it last saved, for the retention sweep. */
  apps(): { app: string; savedAt: number }[];
}

export const LIMITS = { collections: 30, items: 500, itemBytes: 8_000 };
const NAME = /^[a-z0-9_-]{1,40}$/;

export function createFileStore(dir: string, onChange: (app: string) => void = () => {}, now = Date.now): DataBackend {
  const cache = new Map<string, Record<string, Item[]>>();
  const file = (app: string) => join(dir, `${app.replace(/[^A-Za-z0-9_-]/g, "")}.json`);
  const load = (app: string) => {
    let db = cache.get(app);
    if (!db) {
      try { db = JSON.parse(readFileSync(file(app), "utf8")); } catch { db = {}; }
      cache.set(app, db!);
    }
    return db!;
  };
  const save = (app: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(file(app), JSON.stringify(load(app))); onChange(app); };
  const col = (app: string, name: string, create: boolean) => {
    if (!NAME.test(name)) throw new DataError(400, "collection names are lowercase letters, numbers, - and _");
    const db = load(app);
    if (!db[name] && create) {
      if (Object.keys(db).length >= LIMITS.collections) throw new DataError(413, "too many collections");
      db[name] = [];
    }
    return db[name] ?? [];
  };
  const clean = (fields: Record<string, unknown>) => {
    const { id: _i, createdAt: _c, ...rest } = fields;
    if (JSON.stringify(rest).length > LIMITS.itemBytes) throw new DataError(413, "item too large");
    return rest;
  };
  const find = (app: string, name: string, id: string) => {
    const it = col(app, name, false).find((x) => x.id === id);
    if (!it) throw new DataError(404, "item not found");
    return it;
  };
  return {
    list: (app, name) => col(app, name, false),
    add(app, name, fields) {
      const items = col(app, name, true);
      if (items.length >= LIMITS.items) throw new DataError(413, "collection is full");
      const item: Item = { ...clean(fields), id: randomUUID().slice(0, 8), createdAt: now() };
      items.push(item); save(app);
      return item;
    },
    update(app, name, id, patch) {
      const it = find(app, name, id);
      Object.assign(it, clean({ ...it, ...patch }), { id: it.id, createdAt: it.createdAt });
      save(app);
      return it;
    },
    remove(app, name, id) {
      const items = col(app, name, false); const i = items.findIndex((x) => x.id === id);
      if (i < 0) throw new DataError(404, "item not found");
      items.splice(i, 1); save(app);
    },
    drop(app) { rmSync(file(app), { force: true }); cache.delete(app); },
    apps() {
      let names: string[] = [];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { /* nothing saved yet */ }
      return names.map((n) => ({ app: n.slice(0, -5), savedAt: statSync(join(dir, n)).mtimeMs }));
    },
    summary: (app) => Object.entries(load(app)).map(([collection, items]) => ({ collection, count: items.length })),
  };
}
