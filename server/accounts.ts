// Bring your own accounts (#52, docs/accounts.md): per-room tokens kept here, in memory, and never put in RoomState.
import type { AccountKind, AccountsState, AppKey, ConnectedAccount } from "../src/shared/contract.ts";
import { RoomError } from "./room.ts";

export const KINDS: AccountKind[] = ["vercel", "github", "anthropic"];
const LABEL: Record<AccountKind, string> = { vercel: "Vercel token", github: "GitHub token", anthropic: "Anthropic API key" };
const WHERE: Record<AccountKind, string> = {
  vercel: "vercel.com/account/tokens", github: "github.com/settings/tokens (with repo access)", anthropic: "console.anthropic.com/settings/keys",
};

export type Fetcher = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Asks the service who the token belongs to; throws a plain-words 400 if it doesn't work. Never echoes the token. */
export async function checkToken(kind: AccountKind, token: string, fetcher: Fetcher = fetch as unknown as Fetcher): Promise<string> {
  const req: { url: string; headers: Record<string, string> } = {
    vercel: { url: "https://api.vercel.com/v2/user", headers: { authorization: `Bearer ${token}` } },
    github: { url: "https://api.github.com/user", headers: { authorization: `Bearer ${token}`, "user-agent": "overhear", accept: "application/vnd.github+json" } },
    anthropic: { url: "https://api.anthropic.com/v1/models?limit=1", headers: { "x-api-key": token, "anthropic-version": "2023-06-01" } },
  }[kind];
  let res: Awaited<ReturnType<Fetcher>>;
  try { res = await fetcher(req.url, { headers: req.headers }); } catch { throw new RoomError(502, `Couldn't reach ${kind} to check the ${LABEL[kind]}. Try again.`); }
  if (!res.ok) throw new RoomError(400, `That ${LABEL[kind]} didn't work (the service said ${res.status}). Make a new one at ${WHERE[kind]}.`);
  const body = (await res.json().catch(() => ({}))) as { user?: { username?: string }; login?: string };
  return kind === "vercel" ? body.user?.username ?? "Vercel" : kind === "github" ? body.login ?? "GitHub" : "API key";
}

export interface Secret { value: string; host: string; header: string }
export interface Vault {
  connect(roomId: string, kind: AccountKind, token: string): Promise<ConnectedAccount>;
  disconnect(roomId: string, kind: AccountKind): void;
  addAppKey(roomId: string, key: { name: string; host: string; header?: string; value: string }): AppKey;
  removeAppKey(roomId: string, name: string): void;
  /** The room's token for a service, if it connected one. Server-side use only. */
  token(roomId: string, kind: AccountKind): string | undefined;
  appKey(roomId: string, name: string): Secret | undefined;
  /** The public view: who is connected, never a value. */
  view(roomId: string): AccountsState;
}

export function createVault(opts: {
  publish: (roomId: string, a: AccountsState) => void;
  defaults: () => AccountsState["serverDefaults"];
  check?: (kind: AccountKind, token: string) => Promise<string>;
  now?: () => number;
}): Vault {
  const now = opts.now ?? Date.now, check = opts.check ?? ((k, t) => checkToken(k, t));
  const tokens = new Map<string, Map<AccountKind, { value: string; who: ConnectedAccount }>>();
  const keys = new Map<string, Map<string, Secret & { at: number }>>();
  const of = <K, V>(m: Map<string, Map<K, V>>, r: string): Map<K, V> => m.get(r) ?? m.set(r, new Map()).get(r)!;

  function view(roomId: string): AccountsState {
    const a: AccountsState = { appKeys: [], serverDefaults: opts.defaults() };
    for (const [kind, t] of tokens.get(roomId) ?? []) a[kind] = t.who;
    for (const [name, k] of keys.get(roomId) ?? []) a.appKeys.push({ name, host: k.host, header: k.header, at: k.at });
    return a;
  }
  const publish = (roomId: string) => opts.publish(roomId, view(roomId));

  return {
    async connect(roomId, kind, token) {
      const value = token.trim();
      if (!value || value.length > 500 || /\s/.test(value)) throw new RoomError(400, `Paste the ${LABEL[kind]} on its own, with no spaces.`);
      const who: ConnectedAccount = { who: await check(kind, value), at: now() };
      of(tokens, roomId).set(kind, { value, who });
      publish(roomId);
      return who;
    },
    disconnect(roomId, kind) { tokens.get(roomId)?.delete(kind); publish(roomId); },
    addAppKey(roomId, k) {
      const name = k.name.trim(), host = k.host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const header = (k.header ?? "bearer").trim().toLowerCase() || "bearer";
      if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) throw new RoomError(400, "Name it in capitals, like OPENAI_API_KEY.");
      if (host.length > 253 || !/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || /(^|\.)(localhost|internal|local)$/.test(host)) throw new RoomError(400, "The site should look like api.openai.com.");
      if (!/^[a-z0-9-]{1,40}$/.test(header) || ["host", "cookie", "content-length"].includes(header)) throw new RoomError(400, "The header should look like x-api-key, or leave it as bearer.");
      const value = k.value.trim();
      if (!value || value.length > 2000) throw new RoomError(400, "Paste the key itself.");
      const room = of(keys, roomId);
      if (!room.has(name) && room.size >= 20) throw new RoomError(400, "A room can keep up to 20 keys.");
      const at = now();
      room.set(name, { value, host, header, at });
      publish(roomId);
      return { name, host, header, at };
    },
    removeAppKey(roomId, name) { keys.get(roomId)?.delete(name); publish(roomId); },
    token: (roomId, kind) => tokens.get(roomId)?.get(kind)?.value,
    appKey: (roomId, name) => { const k = keys.get(roomId)?.get(name); return k && { value: k.value, host: k.host, header: k.header }; },
    view,
  };
}
