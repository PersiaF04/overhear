// "Save to GitHub": back the built app up in a new private repo with the signed-in gh CLI (no tokens in our code).
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuildState, RoomState } from "../../src/shared/contract.ts";

/** Runs a program without a shell and resolves with its stdout. On Windows "gh" and "git" resolve to their .exe on PATH. */
export type Runner = (cmd: string, args: string[], cwd?: string) => Promise<string>;

export const execRunner: Runner = (cmd, args, cwd) => new Promise((resolve, reject) => {
  execFile(cmd, args, { cwd, timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(new Error(`${cmd} ${args[0]} failed: ${String(stderr || err.message).trim().slice(0, 160)}`));
    else resolve(String(stdout));
  });
});

export interface BuiltApp { roomId: string; html: string; brief: string; url?: string }

/** Writes index.html, BRIEF.md and README.md to a temp dir, commits and pushes a new private repo; returns its URL. */
export type SaveToGithub = (app: BuiltApp) => Promise<string>;

export function readme(app: BuiltApp): string {
  return `# Overhear app ${app.roomId}\n\nA single-page web app built by Overhear from a team conversation: the agents listened, ` +
    `drew the approved designs and wrote this app from them.\n\n${app.url ? `Live: ${app.url}\n\n` : ""}` +
    "## Run it\n\n- Open `index.html` in a browser, or\n- deploy the folder to Vercel (`npx vercel`).\n\n" +
    "`BRIEF.md` is the brief the builder was given.\n";
}

export function createGithubSaver(run: Runner = execRunner, now: () => number = Date.now): SaveToGithub {
  return async (app) => {
    const dir = await mkdtemp(join(tmpdir(), "overhear-repo-"));
    try {
      await writeFile(join(dir, "index.html"), app.html);
      await writeFile(join(dir, "BRIEF.md"), app.brief);
      await writeFile(join(dir, "README.md"), readme(app));
      await run("git", ["init", "-b", "main"], dir);
      await run("git", ["add", "."], dir);
      await run("git", ["-c", "user.name=Overhear", "-c", "user.email=overhear@localhost",
        "commit", "-m", "Built by Overhear from a team conversation"], dir);
      const name = `overhear-${app.roomId.toLowerCase()}-${new Date(now()).toISOString().slice(5, 16).replace(/\D/g, "")}`;
      const out = await run("gh", ["repo", "create", name, "--private", "--source", dir, "--push",
        "--description", "Built by Overhear from a team conversation"], dir);
      const url = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+/.exec(out)?.[0];
      if (!url) throw new Error("gh did not return a repo URL");
      return url;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
}

type ApiFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Saves with a room's own GitHub token through the REST API (#52): no git, no gh, the token never on a command line. */
export function createApiSaver(token: string, fetcher: ApiFetch = fetch as unknown as ApiFetch, now: () => number = Date.now): SaveToGithub {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "overhear", "content-type": "application/json" };
  const call = async (method: string, path: string, body: unknown) => {
    const res = await fetcher(`https://api.github.com${path}`, { method, headers, body: JSON.stringify(body) });
    const out = (await res.json().catch(() => ({}))) as { message?: string; html_url?: string; full_name?: string };
    if (!res.ok) throw new Error(`GitHub said ${res.status}${out.message ? `: ${out.message}` : ""}`.slice(0, 200));
    return out;
  };
  return async (app) => {
    const name = `overhear-${app.roomId.toLowerCase()}-${new Date(now()).toISOString().slice(5, 16).replace(/\D/g, "")}`;
    const repo = await call("POST", "/user/repos", { name, private: true, description: "Built by Overhear from a team conversation" });
    if (!repo.full_name || !repo.html_url) throw new Error("GitHub did not return the new repo");
    const files: [string, string][] = [["index.html", app.html], ["BRIEF.md", app.brief], ["README.md", readme(app)]];
    for (const [path, text] of files) {
      await call("PUT", `/repos/${repo.full_name}/contents/${path}`, { message: `Add ${path} (built by Overhear)`, content: Buffer.from(text).toString("base64") });
    }
    return repo.html_url;
  };
}

/** True when OVERHEAR_GITHUB=1, false when 0; otherwise asks `gh auth status`. */
export async function githubEnabled(env: { OVERHEAR_GITHUB?: string }, run: Runner = execRunner): Promise<boolean> {
  if (env.OVERHEAR_GITHUB === "1") return true;
  if (env.OVERHEAR_GITHUB === "0") return false;
  return run("gh", ["auth", "status"]).then(() => true, () => false);
}

export interface RepoRooms {
  get(roomId: string): RoomState | undefined;
  setBuild(roomId: string, patch: Partial<BuildState>): void;
}

/** Background job for the route: tracks repoSaving / repo / repoError on the room's build state. */
export function createRepoSave(rooms: RepoRooms, built: Map<string, string>, save: SaveToGithub) {
  return async (roomId: string): Promise<void> => {
    const room = rooms.get(roomId);
    const html = built.get(roomId);
    if (!room) return;
    rooms.setBuild(roomId, { repoSaving: true, repoError: undefined });
    try {
      if (!html) throw new Error("the built app is no longer on this server; build it again");
      const repo = await save({ roomId, html, brief: room.build.brief ?? "", url: room.build.url });
      rooms.setBuild(roomId, { repoSaving: false, repo });
    } catch (e) {
      rooms.setBuild(roomId, { repoSaving: false, repoError: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  };
}
