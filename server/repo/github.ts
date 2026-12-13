// #92: reads an existing GitHub repo over HTTPS (no git, no clone): its tree from the REST API and up to ~60 key files raw.
// The token, when given, is only ever sent to GitHub in a header; it is never put in errors or results.

export type RepoFetch = (url: string, init: { headers: Record<string, string> }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/** A failure whose message is safe to show the room as is. */
export class RepoError extends Error {}

export interface RepoFiles {
  fullName: string;
  branch: string;
  /** Every readable file path (after the skips below). */
  tree: string[];
  /** The key files, read in full. Server-side only: never put in RoomState. */
  files: { path: string; text: string }[];
  /** True when GitHub listed only part of a very large tree. */
  truncated: boolean;
}

export const MAX_FILES = 60;
export const MAX_BYTES = 100_000;
const SKIP_DIR = /(^|\/)(node_modules|vendor|vendored|third_party|dist|build|out|target|coverage|\.git|\.next|\.nuxt|\.venv|venv|__pycache__|\.cache|bower_components|Pods)\//;
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|svg|pdf|zip|gz|tgz|tar|7z|jar|woff2?|ttf|otf|eot|mp[34]|wav|mov|avi|exe|dll|so|dylib|bin|wasm|pyc|class|lock)$|(^|\/)package-lock\.json$/i;

/** "owner/name" from a GitHub URL (https://github.com/o/r, .git, /tree/..., or plain "o/r"); null if it isn't one. */
export function parseRepoUrl(url: string): { owner: string; name: string } | null {
  const s = url.trim();
  let path = s;
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(s)) {
    let u: URL;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
    if (!/^(www\.)?github\.com$/i.test(u.hostname) || u.port || u.username) return null;
    path = u.pathname.slice(1);
  }
  const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/.*)?$/.exec(path);
  return m && m[2] !== "." && m[2] !== ".." ? { owner: m[1], name: m[2] } : null;
}

/** Higher = more telling about the architecture; 0 = not a key file. Shallower files win ties. */
export function keyScore(path: string): number {
  const depth = path.split("/").length - 1, base = path.split("/").pop()!.toLowerCase();
  if (/^readme(\.\w+)?$/.test(base)) return depth === 0 ? 100 : 30 - depth;
  if (/^(package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|gemfile|composer\.json)$/.test(base)) return 90 - depth * 5;
  if (/^(dockerfile|(docker-)?compose[\w.-]*\.ya?ml|vercel\.json|fly\.toml|netlify\.toml|serverless\.ya?ml|procfile)$/.test(base)) return 80 - depth * 5;
  if (/^(schema\.prisma|.*\.(sql|graphql|proto))$/.test(base)) return 65 - depth;
  if (/^(main|index|app|server|cli|__main__|manage|wsgi|asgi|lib)\.(ts|tsx|js|jsx|mjs|py|go|rs|java|rb|kt|cs)$/.test(base)) return 70 - depth * 5;
  if (/(^|\/)(routes?|router|api|schemas?|models?|controllers?|handlers?|pages|screens)(\/|\.)/i.test(path) && /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|rb|kt|cs)$/.test(base)) return 50 - depth * 2;
  return 0;
}

export async function readRepo(url: string, opts: { token?: string; fetch?: RepoFetch } = {}): Promise<RepoFiles> {
  const repo = parseRepoUrl(url);
  if (!repo) throw new RepoError("That doesn't look like a GitHub repo link, e.g. https://github.com/owner/name");
  const get = opts.fetch ?? (fetch as unknown as RepoFetch);
  const headers: Record<string, string> = { "user-agent": "overhear", accept: "application/vnd.github+json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const fullName = `${repo.owner}/${repo.name}`;
  const call = async (u: string) => {
    try { return await get(u, { headers }); }
    catch { throw new RepoError("Couldn't reach GitHub. Try again."); }
  };

  let meta = await call(`https://api.github.com/repos/${fullName}`);
  if (meta.status === 401 && opts.token) {
    // The room's token has expired or been revoked: a public repo still reads without it.
    delete headers.authorization;
    meta = await call(`https://api.github.com/repos/${fullName}`);
    if (meta.status === 404 || meta.status === 401) throw new RepoError("The connected GitHub token no longer works: connect GitHub again in Accounts.");
  }
  if (meta.status === 404 || meta.status === 401) {
    throw new RepoError(headers.authorization ? `Couldn't find ${fullName} with the connected GitHub account.` : "This repo is private: connect GitHub in Accounts first");
  }
  if (meta.status === 403 || meta.status === 429) throw new RepoError("GitHub is limiting requests right now. Connect GitHub in Accounts, or try again later.");
  if (!meta.ok) throw new RepoError(`GitHub said ${meta.status} for ${fullName}. Try again.`);
  const branch = String((await meta.json() as { default_branch?: string }).default_branch ?? "main");
  const ref = branch.split("/").map(encodeURIComponent).join("/");

  const t = await call(`https://api.github.com/repos/${fullName}/git/trees/${ref}?recursive=1`);
  if (!t.ok) throw new RepoError(`Couldn't list the files of ${fullName} (GitHub said ${t.status}).`);
  const listed = await t.json() as { tree?: { path: string; type: string; size?: number }[]; truncated?: boolean };
  const entries = (listed.tree ?? [])
    .filter((e) => e.type === "blob" && !SKIP_DIR.test(e.path) && !BINARY.test(e.path) && (e.size ?? 0) <= MAX_BYTES);
  const tree = entries.map((e) => e.path);
  const picks = tree.map((path) => ({ path, score: keyScore(path) })).filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, MAX_FILES);

  const files: RepoFiles["files"] = [];
  for (let i = 0; i < picks.length; i += 8) {
    await Promise.all(picks.slice(i, i + 8).map(async ({ path }) => {
      const enc = path.split("/").map(encodeURIComponent).join("/");
      // raw.githubusercontent.com, not the contents API: it doesn't count against the 60-an-hour anonymous API limit.
      const r = await call(`https://raw.githubusercontent.com/${fullName}/${ref}/${enc}`).catch(() => null);
      const text = r?.ok ? await r.text().catch(() => "") : "";
      if (text && text.length <= MAX_BYTES && !text.includes("\u0000")) files.push({ path, text });
    }));
  }
  files.sort((a, b) => keyScore(b.path) - keyScore(a.path) || a.path.localeCompare(b.path));
  return { fullName, branch, tree, files, truncated: listed.truncated === true };
}
