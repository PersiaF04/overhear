// HTTP for the built-in provider: /apps/:app/db/:collection[/:id]. CORS is open: built apps run sandboxed (origin "null").
import type { IncomingMessage, ServerResponse } from "node:http";
import { DataError, type DataBackend } from "./store.ts";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS", "access-control-allow-headers": "content-type" };
const PATH = /^\/apps\/([^/]+)\/db\/([^/?]+)(?:\/([^/?]+))?\/?(?:\?.*)?$/;

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 16_000) throw new DataError(413, "too large"); }
  try { const v = raw ? JSON.parse(raw) : {}; if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* fall through */ }
  throw new DataError(400, "send a JSON object");
}

/** Handles a /apps/:app/db/... request and returns true, or returns false if the path is not one. */
export function createDataRoutes(store: DataBackend, appExists: (app: string) => boolean) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const m = PATH.exec(req.url ?? "");
    if (!m) return false;
    const [, app, col, id] = m.map((x) => x && decodeURIComponent(x));
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { ...CORS, ...(data === undefined ? {} : { "content-type": "application/json" }) });
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    try {
      if (req.method === "OPTIONS") return send(204), true;
      if (!appExists(app)) throw new DataError(404, "app not found");
      const writes = (req.method === "POST" && !id) || (req.method === "PATCH" && !!id);
      const fields = writes ? await body(req) : {};
      // #119: check again after the upload, with no await before the write, so a room deleted meanwhile stays deleted.
      if (writes && !appExists(app)) throw new DataError(404, "app not found");
      if (req.method === "GET" && !id) send(200, { items: store.list(app, col) });
      else if (req.method === "POST" && !id) send(201, store.add(app, col, fields));
      else if (req.method === "PATCH" && id) send(200, store.update(app, col, id, fields));
      else if (req.method === "DELETE" && id) { store.remove(app, col, id); send(204); }
      else send(405, { error: "method not allowed" });
    } catch (e) {
      send(e instanceof DataError ? e.status : 500, { error: e instanceof DataError ? e.message : "internal error" });
    }
    return true;
  };
}
