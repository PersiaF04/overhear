// Starts the real server once for all specs: no live agents, the fake model, nothing saved to disk.
// A spec that needs other settings (trial.spec.ts) starts its own with launch().
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().once("error", reject);
  s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

/** A server on a free port with `extra` added to the env; its stdout goes to `log` too. */
export async function launch(extra: Record<string, string> = {}) {
  if (!existsSync("dist/index.html")) throw new Error("Run `npm run build` first: the server serves the built UI from dist/.");
  const port = await freePort(), base = `http://localhost:${port}`;
  // Sign-in on, with emails printed to the log (mailLink reads its links from there). localhost: a secure context,
  // so the __Host- cookies and passkeys work over http.
  const log = join(mkdtempSync(join(tmpdir(), "overhear-e2e-")), "server.log");
  const child = spawn(process.execPath, ["server/index.ts"], {
    env: { ...process.env, PORT: String(port), OVERHEAR_AGENTS: "off", OVERHEAR_MODEL: "fake", OVERHEAR_PERSIST: "0", OVERHEAR_GITHUB: "0", VERCEL_TOKEN: "",
      PUBLIC_URL: base, OVERHEAR_SESSION_SECRET: "e2e-only-session-secret-0123456789abcdef", OVERHEAR_MAIL_CONSOLE: "1", OVERHEAR_RESEND_API_KEY: "", ...extra },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.stdout!.on("data", (d: Buffer) => { process.stdout.write(d); appendFileSync(log, d); });
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (i > 100) { child.kill(); throw new Error("server did not start in 10 s"); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, log, stop: () => { child.kill(); } };
}

/** The newest sign-in link the server at `log` printed for this address. */
export async function mailLink(log: string, email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const text = readFileSync(log, "utf8");
    const at = text.lastIndexOf(`mail to ${email}`);
    const m = at >= 0 ? /(http\S+\/account\/password\?token=\S+)/.exec(text.slice(at)) : null;
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no email for ${email}`);
}

export default async function startServer() {
  const { base, log, stop } = await launch();
  process.env.E2E_SERVER_LOG = log;
  process.env.E2E_BASE_URL = base;
  return stop;
}
