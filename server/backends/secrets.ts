// App-key proxy (#52, docs/accounts.md): POST /apps/:room/secret/:name sends one request to that key's own site with
// the key added, so app keys never reach the page. The key's value never appears in a response, error or log.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Vault } from "../accounts.ts";

export type ProxyFetch = (url: string, init: RequestInit) => Promise<Response>;

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
const PATH = /^\/apps\/([^/]+)\/secret\/([^/?]+)\/?(?:\?.*)?$/;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const DROP = ["authorization", "proxy-authorization", "cookie", "host", "content-length"];
const MAX_BODY = 100_000, MAX_RESPONSE = 1_000_000, TIMEOUT_MS = 15_000, PER_MINUTE = 60;

class ProxyError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function envelope(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY + 10_000) throw new ProxyError(413, "That request is too big (100 KB at most)."); }
  try { const v = JSON.parse(raw); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* fall through */ }
  throw new ProxyError(400, "Send JSON like {url, method, headers, body}.");
}

/** Reads at most MAX_RESPONSE bytes of the reply as text. */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE) { await reader.cancel(); throw new ProxyError(502, "The site's reply was too big (1 MB at most)."); }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Handles a /apps/:room/secret/:name request and returns true, or returns false if the path is not one. */
export function createSecretRoutes(vault: Pick<Vault, "appKey">, fetcher: ProxyFetch = fetch, now: () => number = Date.now) {
  const calls = new Map<string, number[]>();
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const m = PATH.exec(req.url ?? "");
    if (!m) return false;
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { ...CORS, ...(data === undefined ? {} : { "content-type": "application/json" }) });
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    try {
      if (req.method === "OPTIONS") return send(204), true;
      if (req.method !== "POST") throw new ProxyError(400, "Call this with POST.");
      const [room, name] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
      const key = vault.appKey(room, name);
      if (!key) throw new ProxyError(404, `This room has no app key called ${name.slice(0, 64)}.`);
      const recent = (calls.get(room) ?? []).filter((t) => now() - t < 60_000);
      if (recent.length >= PER_MINUTE) throw new ProxyError(429, "Too many calls this minute (60 at most). Wait a moment.");
      calls.set(room, [...recent, now()]);

      const { url, method = "GET", headers = {}, body } = await envelope(req);
      let target: URL;
      try { target = new URL(String(url)); } catch { throw new ProxyError(400, "Send a full https:// address as url."); }
      if (target.protocol !== "https:") throw new ProxyError(400, "Only https:// addresses can be called.");
      if (target.username || target.password || target.port || target.hostname !== key.host) throw new ProxyError(403, `${name} can only be sent to https://${key.host}/.`);
      const verb = String(method).toUpperCase();
      if (!METHODS.includes(verb)) throw new ProxyError(400, "The method should be GET, POST, PUT, PATCH or DELETE.");
      if (body !== undefined && body !== null && typeof body !== "string") throw new ProxyError(400, "Send body as a string.");
      if (typeof body === "string" && Buffer.byteLength(body) > MAX_BODY) throw new ProxyError(413, "That request is too big (100 KB at most).");
      if (typeof headers !== "object" || Array.isArray(headers)) throw new ProxyError(400, "Send headers as an object.");

      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        const h = k.toLowerCase();
        if (!/^[a-z0-9-]{1,64}$/.test(h) || typeof v !== "string" || /[\r\n]/.test(v)) throw new ProxyError(400, `The header ${k.slice(0, 64)} isn't valid.`);
        if (!DROP.includes(h) && h !== key.header) out[h] = v;
      }
      if (key.header === "bearer") out.authorization = `Bearer ${key.value}`; else out[key.header] = key.value;

      let reply: Response, text: string;
      try {
        reply = await fetcher(target.href, { method: verb, headers: out, body: typeof body === "string" && verb !== "GET" ? body : undefined,
          redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
        text = (await readCapped(reply)).split(key.value).join("[hidden]"); // a site that echoes the key back can't leak it
      } catch (e) {
        if (e instanceof ProxyError) throw e;
        throw new ProxyError(502, `Couldn't reach ${key.host} (no reply within 15 seconds, or the connection failed).`);
      }
      send(200, { status: reply.status, headers: { "content-type": reply.headers.get("content-type") ?? "" }, body: text });
    } catch (e) {
      send(e instanceof ProxyError ? e.status : 500, { error: e instanceof ProxyError ? e.message : "Something went wrong on the server." });
    }
    return true;
  };
}
