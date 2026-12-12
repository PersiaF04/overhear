// Deploys a single index.html: to Vercel when VERCEL_TOKEN is set, else to an in-memory map served at /apps/:roomId/.
export type Deploy = (roomId: string, html: string) => Promise<string>;

export interface DeployEnv {
  VERCEL_TOKEN?: string;
  VERCEL_TEAM_ID?: string;
  PUBLIC_URL?: string;
}

export interface DeployOptions {
  fetch?: typeof fetch;
  pollMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Fallback store; index.ts serves it. */
  apps?: Map<string, string>;
}

const API = "https://api.vercel.com/v13/deployments";

export function createDeploy(env: DeployEnv, opts: DeployOptions = {}): Deploy {
  const apps = opts.apps ?? new Map<string, string>();
  if (!env.VERCEL_TOKEN) {
    return async (roomId, html) => {
      apps.set(roomId, html);
      return `${env.PUBLIC_URL ?? ""}/apps/${roomId}/`;
    };
  }
  const f = opts.fetch ?? fetch;
  const pollMs = opts.pollMs ?? 2000;
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const team = env.VERCEL_TEAM_ID ? `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}` : "";
  const headers = { authorization: `Bearer ${env.VERCEL_TOKEN}`, "content-type": "application/json" };

  async function call(url: string, init?: RequestInit): Promise<Record<string, any>> {
    const res = await f(url, { ...init, headers, signal: AbortSignal.timeout(15_000) });
    const data = await res.json().catch(() => ({})) as Record<string, any>;
    if (!res.ok) throw new Error(`vercel ${res.status}: ${data.error?.message ?? "request failed"}`);
    return data;
  }

  return async (roomId, html) => {
    const body = {
      name: "overhear-" + roomId.toLowerCase(),
      files: [{ file: "index.html", data: html }],
      projectSettings: { framework: null },
      target: "production",
    };
    let d = await call(API + team, { method: "POST", body: JSON.stringify(body) });
    const deadline = Date.now() + timeoutMs;
    while (d.readyState !== "READY") {
      if (d.readyState === "ERROR" || d.readyState === "CANCELED") throw new Error(`vercel deployment ${d.readyState}`);
      if (Date.now() > deadline) throw new Error("vercel deployment timed out");
      await sleep(pollMs);
      d = await call(`${API}/${encodeURIComponent(d.id)}${team}`);
    }
    // New Vercel projects default to Vercel Authentication; the built app is for anyone with the QR code.
    if (d.projectId) {
      await call(`https://api.vercel.com/v9/projects/${encodeURIComponent(d.projectId)}${team}`, {
        method: "PATCH", body: JSON.stringify({ ssoProtection: null }),
      }).catch((e) => console.warn("could not make the built app public:", (e as Error).message));
    }
    return "https://" + (d.alias?.[0] ?? d.url);
  };
}
