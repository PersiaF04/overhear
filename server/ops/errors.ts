// Error tracking without a third-party account (#123): a small ring buffer plus one JSON log line per error.
// Only a scrubbed, one-line message is kept: never transcript text, prompts, tokens or keys.
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { BuildState } from "../../src/shared/contract.ts";
import type { RunModel } from "../ports.ts";

export type ErrorSource = "server" | "build" | "agent" | "client";
/** `count` > 1: the same error repeated back to back; `at` is the latest time. */
export interface ErrorEntry { at: string; source: ErrorSource; message: string; stack?: string[]; count?: number }

const SECRET = /\b(?:sk-[\w-]{8,}|gh[pousr]_\w{16,}|github_pat_\w+|xox[a-z]-[\w-]+|AKIA[0-9A-Z]{16})/g;

/** One line, capped; model output, quoted text and anything that looks like a credential are hidden. */
export function scrub(text: unknown, max = 200): string {
  return String(text ?? "").split(/[\r\n\u2028\u2029]/)[0]
    .replace(/(claude (?:error|exited -?\d+|timed out[^:]*)):.*/i, "$1: [details hidden]")
    .replace(/(["'`])(?:(?!\1).)*\1/g, "$1…$1") // quoted text is often what someone said or typed
    .replace(/\bbearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(token|key|secret|password|authorization)(\s*[=:]\s*)\S+/gi, "$1$2[redacted]")
    .replace(SECRET, "[redacted]")
    .replace(/[A-Za-z0-9+_-]{32,}/g, "[redacted]")
    .slice(0, max);
}

/** The top stack frames ("at fn (file:line:col)"): code locations only, no values. */
const frames = (e: unknown) => e instanceof Error && e.stack ? e.stack.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 5).map((l) => scrub(l.trim())) : [];
const describe = (e: unknown) => e instanceof Error ? `${e.name}: ${e.message}` : typeof e === "string" ? e : "non-error value thrown";

export function createErrorLog({ size = 50, log = (line: string) => console.error(line), now = () => new Date() } = {}) {
  // One buffer per source, so a flood of one kind (bad public requests, browser reports) can't push out failed builds.
  const buffers = new Map<ErrorSource, { seq: number; entry: ErrorEntry }[]>();
  let seq = 0;
  function capture(source: ErrorSource, e: unknown): void {
    const stack = source === "server" ? frames(e) : [];
    const entry: ErrorEntry = { at: now().toISOString(), source, message: scrub(describe(e)), ...(stack.length ? { stack } : {}) };
    log(JSON.stringify({ level: "error", ...entry }));
    const buf = buffers.get(source) ?? []; buffers.set(source, buf);
    const last = buf.at(-1);
    if (last?.entry.message === entry.message && String(last.entry.stack) === String(entry.stack)) { last.entry = { ...entry, count: (last.entry.count ?? 1) + 1 }; last.seq = ++seq; return; }
    buf.push({ seq: ++seq, entry });
    if (buf.length > size) buf.shift();
  }
  return {
    capture,
    /** Newest first, across all sources. */
    list: (): ErrorEntry[] => [...buffers.values()].flat().sort((a, b) => b.seq - a.seq).map((x) => x.entry),
    /** Agent turns swallow their errors (the agent shows "Model unavailable"): record them on the way. */
    watchAgents: (run: RunModel): RunModel => (input) => run(input).catch((e: unknown) => {
      if (input.purpose === "agent" && !/^aborted$/.test((e as Error)?.message)) capture("agent", e);
      throw e;
    }),
    /** A failed build (status "failed") or change (status stays "live") sets an error: record each one. */
    watchBuilds<T extends { setBuild(roomId: string, patch: Partial<BuildState>): void }>(rooms: T): T {
      return { ...rooms, setBuild(roomId: string, patch: Partial<BuildState>) {
        if (patch.error) capture("build", patch.error);
        rooms.setBuild(roomId, patch);
      } };
    },
  };
}
export type ErrorLog = ReturnType<typeof createErrorLog>;

function same(a: string, b: string): boolean {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** GET /api/health/errors: the recent errors, only with header x-admin-token = OVERHEAR_ADMIN_TOKEN (404 when unset). */
export function errorsRoute(log: ErrorLog, token = () => process.env.OVERHEAR_ADMIN_TOKEN) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const want = token(); const got = req.headers["x-admin-token"];
    const status = !want ? 404 : req.method !== "GET" ? 405 : typeof got === "string" && same(got, want) ? 200 : 401;
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(status === 200 ? { errors: log.list() } : { error: status === 404 ? "not found" : status === 405 ? "method not allowed" : "unauthorized" }));
  };
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0;

/** The browser's address. Behind a local proxy or tunnel (cloudflared, Caddy) every request comes from loopback,
 *  so the proxy's forwarded address is used then; a direct caller can't spoof it that way. */
export function clientAddress(req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? "";
  if (!/^(?:127\.|::1$|::ffff:127\.)/.test(direct)) return direct;
  const fwd = req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"];
  return (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0].trim() || direct;
}

/** POST /api/client-errors: a browser error report. Size-capped, rate-limited per address and overall; keeps no page content. */
export function clientErrorsRoute(log: ErrorLog, { maxBytes = 2048, perMinute = 10, allPerMinute = 60, now = Date.now } = {}) {
  let windowStart = 0; let all = 0; const byAddr = new Map<string, number>();
  const allowed = (addr: string) => {
    if (now() - windowStart >= 60_000) { windowStart = now(); all = 0; byAddr.clear(); }
    const n = (byAddr.get(addr) ?? 0) + 1;
    if (n > perMinute || all >= allPerMinute) return false;
    byAddr.set(addr, n); all++;
    return true;
  };
  return (req: IncomingMessage, res: ServerResponse): void => {
    const reply = (status: number) => { res.writeHead(status, { "cache-control": "no-store" }); res.end(); };
    if (req.method !== "POST") return reply(405);
    if (!allowed(clientAddress(req))) { req.resume(); return reply(429); }
    let body = ""; let over = false;
    req.setEncoding("utf8");
    req.on("data", (d: string) => { if (over) return; body += d; if (body.length > maxBytes) { over = true; reply(413); } });
    req.on("end", () => {
      if (over) return;
      let r: Record<string, unknown>;
      try { r = JSON.parse(body) as Record<string, unknown>; } catch { return reply(400); }
      if (!r || typeof r.message !== "string") return reply(400);
      const kind = r.kind === "rejection" ? "unhandled rejection" : "error";
      const file = typeof r.file === "string" ? r.file.split(/[?#]/)[0].slice(-80) : "";
      log.capture("client", `${kind}: ${r.message}${file ? ` at ${file}:${num(r.line)}:${num(r.col)}` : ""}`);
      reply(204);
    });
  };
}
