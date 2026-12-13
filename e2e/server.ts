// Starts the real server once for all specs: no live agents, the fake model, nothing saved to disk.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().once("error", reject);
  s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

export default async function startServer() {
  if (!existsSync("dist/index.html")) throw new Error("Run `npm run build` first: the server serves the built UI from dist/.");
  const port = await freePort();
  const child = spawn(process.execPath, ["server/index.ts"], {
    env: { ...process.env, PORT: String(port), OVERHEAR_AGENTS: "off", OVERHEAR_MODEL: "fake", OVERHEAR_PERSIST: "0", OVERHEAR_GITHUB: "0", VERCEL_TOKEN: "", PUBLIC_URL: "" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (i > 100) { child.kill(); throw new Error("server did not start in 10 s"); }
    await new Promise((r) => setTimeout(r, 100));
  }
  process.env.E2E_BASE_URL = base;
  return () => { child.kill(); };
}
