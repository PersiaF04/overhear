// Sends the page's own crashes to POST /api/client-errors (#123): the error message and code location only,
// never the page's content or a rejected promise's value. At most 5 different reports per page load.
export interface ErrorReport { kind: "error" | "rejection"; message: string; file?: string; line?: number; col?: number }

const post = (r: ErrorReport) => void fetch("/api/client-errors", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r), keepalive: true,
}).catch(() => {});

/** Only the path of the script (no query or other origin's URL), so tokens in links never leave. */
function path(file: string): string | undefined {
  try { return file ? new URL(file).pathname : undefined; } catch { return undefined; }
}

export function reportErrors(win: Pick<Window, "addEventListener"> = window, send: (r: ErrorReport) => void = post, max = 5): void {
  const seen = new Set<string>();
  const report = (r: ErrorReport) => {
    const key = `${r.kind}:${r.message}`;
    if (seen.size >= max || seen.has(key)) return;
    seen.add(key);
    send({ ...r, message: r.message.slice(0, 300) });
  };
  win.addEventListener("error", (e: ErrorEvent) => report({ kind: "error", message: e.message || "script error", file: path(e.filename), line: e.lineno, col: e.colno }));
  win.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) =>
    report({ kind: "rejection", message: e.reason instanceof Error ? `${e.reason.name}: ${e.reason.message}` : "non-error rejection" }));
}
