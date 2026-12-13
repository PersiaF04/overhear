// #92: "Add a repo": read it, map it and keep RoomState.repo up to date (reading -> ready | failed).
// The token and the file contents stay in this function call; RoomState only gets the summary and the map.
import type { RoomRepo, RoomState } from "../../src/shared/contract.ts";
import type { RunModel } from "../ports.ts";
import { RoomError } from "../room.ts";
import { parseRepoUrl, readRepo, RepoError } from "./github.ts";
import { mapRepo } from "./map.ts";

export interface RepoReaderDeps {
  rooms: { get(roomId: string): RoomState | undefined; setRepo(roomId: string, repo: RoomRepo | undefined): void };
  run: RunModel;
  /** The room's GitHub token, if it connected one (server/accounts.ts). */
  token: (roomId: string) => string | undefined;
  read?: typeof readRepo;
  now?: () => number;
  /** Called once a map is ready (#92 part 4: the Architect proposes the current architecture). */
  onReady?: (roomId: string, repo: RoomRepo) => void;
}

export type RepoReader = ReturnType<typeof createRepoReader>;

export function createRepoReader(deps: RepoReaderDeps) {
  const read = deps.read ?? readRepo, now = deps.now ?? Date.now;
  /** Bumped on every add/remove, so a slow read that was replaced never overwrites the newer state. */
  const gen = new Map<string, number>();
  /** Replacing or removing a repo cancels its model call, even while it waits in the shared queue. */
  const calls = new Map<string, AbortController>();
  const next = (roomId: string) => {
    calls.get(roomId)?.abort(); calls.delete(roomId);
    const n = (gen.get(roomId) ?? 0) + 1; gen.set(roomId, n); return n;
  };

  async function work(roomId: string, url: string, mine: number, base: RoomRepo): Promise<void> {
    const live = () => gen.get(roomId) === mine && !!deps.rooms.get(roomId);
    let next: RoomRepo;
    try {
      const files = await read(url, { token: deps.token(roomId) });
      if (!live()) return;
      const ac = new AbortController(); calls.set(roomId, ac);
      const { summary, map } = await mapRepo(files, (input) => deps.run({ ...input, signal: ac.signal }), roomId);
      if (calls.get(roomId) === ac) calls.delete(roomId);
      next = { ...base, fullName: files.fullName, branch: files.branch, status: "ready", summary, map, at: now() };
    } catch (e) {
      next = { ...base, status: "failed", error: e instanceof RepoError ? e.message : "Couldn't read the repo. Try again.", at: now() };
    }
    if (!live()) return;
    deps.rooms.setRepo(roomId, next);
    if (next.status === "ready") deps.onReady?.(roomId, next);
  }

  return {
    /** Starts reading in the background; throws a 400 at once for a link that isn't a GitHub repo. */
    add(roomId: string, url: string): Promise<void> {
      const repo = parseRepoUrl(url);
      if (!repo) throw new RoomError(400, "That doesn't look like a GitHub repo link, e.g. https://github.com/owner/name");
      const mine = next(roomId);
      const base: RoomRepo = { url: url.trim(), fullName: `${repo.owner}/${repo.name}`, branch: "", status: "reading", at: now() };
      deps.rooms.setRepo(roomId, base);
      return work(roomId, url, mine, base);
    },
    remove(roomId: string): void {
      next(roomId);
      deps.rooms.setRepo(roomId, undefined);
    },
  };
}
