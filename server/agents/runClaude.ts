// The real RunModel: one lean, tool-less `claude -p` call per agent turn.
import { spawn } from "node:child_process";
import type { RunModel } from "../ports.ts";

export function claudeArgs(system: string): string[] {
  return ["-p", "--output-format", "json", "--model", "sonnet", "--max-turns", "1",
    "--strict-mcp-config", "--setting-sources", "", "--tools", "", "--system-prompt", system];
}

/** Pulls `.result` out of the `--output-format json` envelope. */
export function parseEnvelope(stdout: string): string {
  const env = JSON.parse(stdout) as { result?: unknown; is_error?: boolean };
  if (env.is_error || typeof env.result !== "string") throw new Error(`claude error: ${String(env.result ?? "no result")}`);
  return env.result;
}

const quote = (a: string) => `"${a.replace(/"/g, '""')}"`;

export const runClaude: RunModel = ({ system, prompt, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const bin = process.env.OVERHEAR_CLAUDE_BIN ?? "claude";
    const shell = /\.cmd$/i.test(bin);
    const args = claudeArgs(system);
    const child = spawn(shell ? quote(bin) : bin, shell ? args.map(quote) : args, {
      shell, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    let out = ""; let err = ""; let done = false;
    const finish = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const timer = setTimeout(() => finish(() => { child.kill(); reject(new Error(`claude timed out after ${timeoutMs} ms`)); }), timeoutMs);
    child.stdout.on("data", (d: Buffer) => { out += d; });
    child.stderr.on("data", (d: Buffer) => { err += d; });
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code) => finish(() => {
      try { resolve(parseEnvelope(out)); }
      catch (e) { reject(new Error(`claude exited ${code}: ${err.slice(0, 300) || (e as Error).message}`)); }
    }));
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
