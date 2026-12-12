// Serves the built UI (dist/) so one URL hosts the app and the API. Unknown paths get index.html (SPA).
import { createReadStream, existsSync, statSync } from "node:fs";
import { pipeline } from "node:stream";
import { extname, join, normalize, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon",
};

export function createStatic(root = resolve(import.meta.dirname, "../dist")) {
  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!existsSync(join(root, "index.html"))) return false;
    let path = "/";
    try { path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname); } catch { /* malformed: serve index */ }
    let file = normalize(join(root, path));
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    pipeline(createReadStream(file), res, () => {});
    return true;
  };
}
