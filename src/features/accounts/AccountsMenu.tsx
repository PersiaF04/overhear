// The host connects the team's own Vercel/GitHub/AI-builder accounts (docs/accounts.md).
// Tokens are write-only: sent once, never shown again — RoomState only carries who they belong to.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../lib/api.ts";
import type { AccountKind, AccountsState, AppKey, Participant, RoomState } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";

type Service = { kind: AccountKind; label: string; where: string; needed?: string; defKey: keyof AccountsState["serverDefaults"] };
const SERVICES: Service[] = [
  { kind: "vercel", label: "Vercel", where: "https://vercel.com/account/tokens", defKey: "vercel" },
  { kind: "github", label: "GitHub", where: "https://github.com/settings/tokens/new?scopes=repo", needed: "needed to save to GitHub", defKey: "github" },
  { kind: "anthropic", label: "AI builder", where: "https://console.anthropic.com/settings/keys", needed: "needed to write the app", defKey: "builder" },
];

/** Host-only: one row per service in a small panel behind an "Accounts" button in the top bar. */
export function AccountsMenu({ room, me }: PanelProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!room.accounts || me?.id !== room.hostId) return null;
  return (
    <div ref={box} className="relative shrink-0">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true"
        className="rounded-md border border-line px-3 py-1 text-sm hover:bg-ground">
        Accounts <span className="text-muted" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div role="dialog" aria-label="Accounts" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-md border border-line bg-panel px-3 shadow-lg max-[900px]:fixed max-[900px]:inset-x-4 max-[900px]:top-16 max-[900px]:w-auto">
          {SERVICES.map((svc) => <ServiceRow key={svc.kind} room={room} me={me} svc={svc} accounts={room.accounts!} />)}
          <AppKeys room={room} me={me} keys={room.accounts.appKeys} />
        </div>
      )}
    </div>
  );
}

/** Keys the built app may use: only name + site are shown; the value is write-only like the service tokens. */
function AppKeys({ room, me, keys }: { room: RoomState; me: Participant | null; keys: AppKey[] }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", host: "", header: "", value: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!me || busy) return;
    setBusy(true); setError(null);
    try {
      await api.addAppKey(room.id, me.id, { name: form.name.trim(), host: form.host.trim(), value: form.value, header: form.header.trim() || undefined });
      setAdding(false);
    } catch (err) { setError((err as Error).message); }
    finally { setForm({ name: "", host: "", header: "", value: "" }); setBusy(false); }
  };
  return (
    <div className="border-t border-line py-2.5">
      <p className="text-sm font-semibold">Keys your app can use</p>
      <p className="pb-1 text-xs text-muted">The key never reaches the page — the app asks the server for it.</p>
      {keys.map((k) => (
        <div key={k.name} className="flex items-center gap-2 py-0.5">
          <span className="min-w-0 flex-1 truncate text-sm"><span className="font-mono text-xs">{k.name}</span> <span className="text-muted">→ {k.host}</span></span>
          <button type="button" className="shrink-0 text-xs text-muted underline" disabled={busy}
            onClick={() => { if (me) { setBusy(true); api.removeAppKey(room.id, me.id, k.name).catch((e) => setError((e as Error).message)).finally(() => setBusy(false)); } }}>
            Remove
          </button>
        </div>
      ))}
      {adding ? (
        <form onSubmit={submit} className="mt-1.5 flex flex-col gap-1.5">
          <input className="field h-8 w-full px-2 text-sm" required value={form.name} onChange={field("name")}
            placeholder="Name, e.g. OPENAI_API_KEY" aria-label="Key name" />
          <input className="field h-8 w-full px-2 text-sm" required value={form.host} onChange={field("host")}
            placeholder="Site, e.g. api.openai.com" aria-label="Site" />
          <input className="field h-8 w-full px-2 text-sm" value={form.header} onChange={field("header")}
            placeholder="Header (optional, e.g. x-api-key)" aria-label="Header (optional)" />
          <input className="field h-8 w-full px-2 text-sm" type="password" autoComplete="off" required
            value={form.value} onChange={field("value")} placeholder="The key" aria-label="Key value" />
          <div className="flex items-center gap-2">
            <button type="button" className="text-xs text-muted underline" onClick={() => setAdding(false)}>Cancel</button>
            <button type="submit" className="btn btn-air ml-auto h-7 px-2.5 text-xs" disabled={busy}>Add key</button>
          </div>
        </form>
      ) : (
        <button type="button" className="mt-1 text-xs underline" onClick={() => setAdding(true)}>Add a key</button>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-air">{error}</p>}
    </div>
  );
}

function stateLine(svc: Service, accounts: AccountsState): string {
  const c = accounts[svc.kind];
  if (c) return `Connected as ${c.who}`;
  if (accounts.serverDefaults[svc.defKey]) return "Not connected · using the server's account";
  return svc.needed ? `Not connected · ${svc.needed}` : "Not connected";
}

function ServiceRow({ room, me, svc, accounts }: { room: RoomState; me: Participant | null; svc: Service; accounts: AccountsState }) {
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = accounts[svc.kind];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!me || busy || !token.trim()) return;
    setBusy(true); setError(null);
    try {
      await api.connectAccount(room.id, me.id, svc.kind, token.trim());
      setEditing(false);
    } catch (err) { setError((err as Error).message); }
    finally { setToken(""); setBusy(false); }
  };
  return (
    <div className="border-b border-line py-2.5 last:border-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{svc.label}</span>
          <span className="block text-xs text-muted">{stateLine(svc, accounts)}</span>
        </span>
        {connected ? (
          <button type="button" className="shrink-0 text-xs text-muted underline" disabled={busy}
            onClick={() => { if (me) { setBusy(true); api.disconnectAccount(room.id, me.id, svc.kind).catch((e) => setError((e as Error).message)).finally(() => setBusy(false)); } }}>
            Disconnect
          </button>
        ) : (
          <button type="button" className="shrink-0 text-xs underline" onClick={() => setEditing((o) => !o)}>
            {editing ? "Cancel" : "Connect"}
          </button>
        )}
      </div>
      {editing && !connected && (
        <form onSubmit={submit} className="mt-1.5 flex flex-col gap-1.5">
          <input className="field h-8 w-full px-2 text-sm" type="password" autoComplete="off" required
            value={token} placeholder="Paste the token" aria-label={`${svc.label} token`}
            onChange={(e) => setToken(e.target.value)} />
          <div className="flex items-center gap-2">
            <a className="text-xs text-muted underline" href={svc.where} target="_blank" rel="noopener noreferrer">Where do I get this?</a>
            <button type="submit" className="btn btn-air ml-auto h-7 px-2.5 text-xs" disabled={busy || !token.trim()}>
              {busy ? "Checking…" : "Connect"}
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-air">{error}</p>}
    </div>
  );
}
