// Starts the real server once for all specs: no live agents, the fake model, nothing saved to disk.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().once("error", reject);
  s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

export default async function startServer() {
  if (!existsSync("dist/index.html")) throw new Error("Run `npm run build` first: the server serves the built UI from dist/.");
  const port = await freePort(), base = `http://localhost:${port}`;
  // Sign-in on, with emails printed to the log (auth.spec.ts reads its links from there). localhost: a secure context,
  // so the __Host- cookies and passkeys work over http.
  const log = join(mkdtempSync(join(tmpdir(), "overhear-e2e-")), "server.log");
  const child = spawn(process.execPath, ["server/index.ts"], {
    env: { ...process.env, PORT: String(port), OVERHEAR_AGENTS: "off", OVERHEAR_MODEL: "fake", OVERHEAR_PERSIST: "0", OVERHEAR_GITHUB: "0", VERCEL_TOKEN: "",
      PUBLIC_URL: base, OVERHEAR_SESSION_SECRET: "e2e-only-session-secret-0123456789abcdef", OVERHEAR_MAIL_CONSOLE: "1", OVERHEAR_RESEND_API_KEY: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.stdout!.on("data", (d: Buffer) => { process.stdout.write(d); appendFileSync(log, d); });
  process.env.E2E_SERVER_LOG = log;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (i > 100) { child.kill(); throw new Error("server did not start in 10 s"); }
    await new Promise((r) => setTimeout(r, 100));
  }
  process.env.E2E_BASE_URL = base;
  return () => { child.kill(); };
}
