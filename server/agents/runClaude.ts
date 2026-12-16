// The real RunModel: one lean, tool-less `claude -p` call per agent turn.
import { spawn } from "node:child_process";
import type { RunInput, RunModel } from "../ports.ts";

/** The CLI's model alias: lean agent turns run on haiku (#231); everything else stays on sonnet. */
export const cliModel = ({ engine, purpose }: Pick<RunInput, "engine" | "purpose">) => engine === "lean" && purpose === "agent" ? "haiku" : "sonnet";

export function claudeArgs(system: string, stream = false, model = "sonnet"): string[] {
  const format = stream ? ["stream-json", "--verbose", "--include-partial-messages"] : ["json"];
  return ["-p", "--output-format", ...format, "--model", model, "--max-turns", "1",
    "--strict-mcp-config", "--setting-sources", "", "--tools", "", "--system-prompt", system];
}

/** Pulls `.result` out of the `--output-format json` envelope. */
export function parseEnvelope(stdout: string): string {
  const env = JSON.parse(stdout) as { result?: unknown; is_error?: boolean };
  if (env.is_error || typeof env.result !== "string") throw new Error(`claude error: ${String(env.result ?? "no result")}`);
  return env.result;
}

/** Reads one stream-json line: a text delta, the final result, or nothing. */
export function parseStreamLine(line: string): { delta?: string; result?: string; error?: string } {
  let ev: { type?: string; event?: { type?: string; delta?: { type?: string; text?: string } }; result?: unknown; is_error?: boolean };
  try { ev = JSON.parse(line); } catch { return {}; }
  if (ev.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event.delta?.type === "text_delta") return { delta: ev.event.delta.text ?? "" };
  if (ev.type === "result") return ev.is_error || typeof ev.result !== "string" ? { error: String(ev.result ?? "no result") } : { result: ev.result };
  return {};
}

const quote = (a: string) => `"${a.replace(/"/g, '""')}"`;

export const runClaude: RunModel = ({ system, prompt, timeoutMs, onText, signal, apiKey, engine, purpose }) =>
  new Promise((resolve, reject) => {
    const bin = process.env.OVERHEAR_CLAUDE_BIN ?? "claude";
    const shell = /\.cmd$/i.test(bin);
    if (signal?.aborted) return reject(new Error("aborted"));
    const args = claudeArgs(system, !!onText, cliModel({ engine, purpose }));
    const child = spawn(shell ? quote(bin) : bin, shell ? args.map(quote) : args, {
      shell, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, ...(apiKey ? { env: { ...process.env, ANTHROPIC_API_KEY: apiKey } } : {}),
    });
    let out = ""; let err = ""; let done = false;
    const finish = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const timer = setTimeout(() => finish(() => { child.kill(); reject(new Error(`claude timed out after ${timeoutMs} ms`)); }), timeoutMs);
    let soFar = ""; let tail = ""; let result: string | undefined; let failure: string | undefined;
    child.stdout.on("data", (d: Buffer) => {
      if (!onText) { out += d; return; }
      const lines = (tail + d).split("\n"); tail = lines.pop() ?? "";
      for (const line of lines) {
        const r = parseStreamLine(line);
        if (r.delta) { soFar += r.delta; onText(soFar); }
        if (r.result !== undefined) result = r.result;
        if (r.error) failure = r.error;
      }
    });
    signal?.addEventListener("abort", () => finish(() => { child.kill(); reject(new Error("aborted")); }), { once: true });
    child.stderr.on("data", (d: Buffer) => { err += d; });
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code) => finish(() => {
      if (onText) {
        const last = parseStreamLine(tail);
        if (last.result !== undefined) result = last.result;
        if (last.error) failure = last.error;
        if (result !== undefined) return resolve(result);
        return reject(new Error(`claude exited ${code}: ${failure ? `claude error: ${failure}` : err.slice(0, 300) || "no result"}`));
      }
      try { resolve(parseEnvelope(out)); }
      catch (e) { reject(new Error(`claude exited ${code}: ${err.slice(0, 300) || (e as Error).message}`)); }
    }));
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
