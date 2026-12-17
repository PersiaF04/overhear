// Typed helpers for every route in src/shared/contract.ts.
import { API, type AccountKind, type AppKey, type ApprovalMode, type AuthOptions, type BuildMode, type ConnectedAccount, type ExportedIssue, type MyRoom, type Note, type PasskeySummary, type NoteKind, type Participant, type ParticipantId, type Proposal, type Recap, type RoomState, type SiteLinks, type User, type Utterance, type Vote } from "../shared/contract.ts";

/** Headers for a POST in a room: the secret this browser got when it joined (#54). */
export function authHeaders(url: string): Record<string, string> {
  const room = /\/api\/rooms\/([^/]+)\//.exec(url)?.[1];
  const key = room ? loadIdentity(decodeURIComponent(room))?.key : undefined;
  const create = url === API.createRoom ? createToken() : undefined;
  return { "content-type": "application/json", ...(key ? { "x-overhear-key": key } : {}), ...(create ? { "x-overhear-create-token": create } : {}) };
}

/** OVERHEAR_CREATE_TOKEN (docs/hosting.md): the owner opens the site once as /?create=<token>; this browser keeps it
 * for this origin and sends it only when starting a room. Never in the bundle. */
function createToken(): string | undefined {
  const fromUrl = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("create");
  if (fromUrl) { localStorage.setItem("overhear:create-token", fromUrl); history.replaceState(null, "", location.pathname); }
  return fromUrl ?? (typeof localStorage === "undefined" ? undefined : localStorage.getItem("overhear:create-token") ?? undefined);
}

/** #189: random per tab, so a person on two devices starts and stops listening per device. */
export const deviceId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);

async function call<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: "POST", headers: authHeaders(url), body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    // #132: the server lost this room's key hashes — the saved identity is dead; clear it and re-prompt.
    if (res.status === 403 && /join the room again/i.test(String(err.error))) {
      const room = /\/api\/rooms\/([^/]+)\//.exec(url)?.[1];
      if (room) {
        localStorage.removeItem(key(decodeURIComponent(room)));
        dispatchEvent(new Event("overhear:rejoin"));
      }
    }
    throw Object.assign(new Error(err.error ?? `HTTP ${res.status}`), { status: res.status });
  }
  return res.status === 204 || res.status === 202 ? (undefined as T) : res.json();
}

export const api = {
  createRoom: (title?: string) => call<{ roomId: string }>(API.createRoom, { title }),
  room: (roomId: string) => call<RoomState>(API.room(roomId)),
  join: (roomId: string, name: string) => call<Participant & { key?: string }>(API.join(roomId), { name }),
  listening: (roomId: string, participantId: string, listening: boolean) =>
    call<void>(API.listening(roomId), { participantId, listening, deviceId }),
  utterance: (roomId: string, participantId: string, text: string) =>
    call<Utterance>(API.utterance(roomId), { participantId, text }),
  vote: (roomId: string, proposalId: string, participantId: string, vote: Vote) =>
    call<Proposal>(API.vote(roomId, proposalId), { participantId, vote }),
  settings: (roomId: string, participantId: string, approvalMode: ApprovalMode) =>
    call<void>(API.settings(roomId), { participantId, approvalMode }),
  nudge: (roomId: string, participantId: string) => call<void>(API.nudge(roomId), { participantId }),
  replay: (roomId: string, script = "demo") => call<void>(API.replay(roomId), { script }),
  mute: (roomId: string, participantId: string, targetId: string, muted: boolean) =>
    call<void>(API.mute(roomId), { participantId, targetId, muted }),
  /** docs/shared-mic.md: "That's me" — claim a shared-mic voice (voiceConsent is required, #163),
   * or give it back (remove). 403 while voice matching is off; 409 when someone else claimed it. */
  claimSpeaker: (roomId: string, participantId: string, speakerId: string, remove = false, voiceConsent = false) =>
    call<void>(API.claimSpeaker(roomId, speakerId), { participantId, ...(remove ? { remove: true } : { voiceConsent }) }),
  /** #163 (host only): let the shared mic match voices so people can claim them. Off also undoes every claim. */
  setVoiceMatching: (roomId: string, participantId: string, on: boolean) =>
    call<void>(API.voiceMatching(roomId), { participantId, on }),
  /** docs/room-control.md: any member edits, reprioritises or removes a note; 204 when removed. */
  updateNote: (roomId: string, participantId: string, noteId: string,
    patch: { text?: string; kind?: NoteKind; priority?: Note["priority"]; remove?: true }) =>
    call<Note | void>(`/api/rooms/${roomId}/notes/${noteId}`, { participantId, ...patch }),
  build: (roomId: string, participantId: string, mode: BuildMode = "page") => call<void>(API.build(roomId), { participantId, mode }),
  saveRepo: (roomId: string, participantId: string) => call<void>(API.saveRepo(roomId), { participantId }),
  // docs/existing-repo.md (#92): host adds a GitHub repo (202, read in background) or clears it (204).
  addRepo: (roomId: string, participantId: string, url: string) =>
    call<void>(API.repo(roomId), { participantId, url }),
  removeRepo: (roomId: string, participantId: string) =>
    call<void>(API.repo(roomId), { participantId, remove: true }),
  // docs/accounts.md: host connects a service token (400 {error} in plain words when wrong) or disconnects it (204).
  connectAccount: (roomId: string, participantId: string, kind: AccountKind, token: string) =>
    call<ConnectedAccount>(API.accounts(roomId), { participantId, kind, token }),
  disconnectAccount: (roomId: string, participantId: string, kind: AccountKind) =>
    call<void>(API.accounts(roomId), { participantId, kind, remove: true }),
  addAppKey: (roomId: string, participantId: string, key: { name: string; host: string; value: string; header?: string }) =>
    call<AppKey>(API.appKeys(roomId), { participantId, ...key }),
  removeAppKey: (roomId: string, participantId: string, name: string) =>
    call<void>(API.appKeys(roomId), { participantId, name, remove: true }),
  // docs/build-steering.md: steer a running or live build.
  buildChange: (roomId: string, participantId: string, text: string) =>
    call<void>(`/api/rooms/${roomId}/build/change`, { participantId, text }),
  buildChangeDecision: (roomId: string, participantId: string, changeId: string, decision: "apply" | "reject") =>
    call<void>(`/api/rooms/${roomId}/build/change/${changeId}`, { participantId, decision }),
  buildUndo: (roomId: string, participantId: string) =>
    call<void>(`/api/rooms/${roomId}/build/undo`, { participantId }),
  /** Latest app preview, or null when there is nothing yet (204). */
  buildPreview: async (roomId: string) => {
    const res = await fetch(`/api/rooms/${roomId}/build/preview`);
    return res.ok ? res.text() : null;
  },
  // docs/privacy.md (#119)
  consent: (roomId: string, participantId: string) =>
    call<void>(API.consent(roomId), { participantId }),
  setRetention: (roomId: string, participantId: string, retentionDays: number) =>
    call<void>(API.privacy(roomId), { participantId, retentionDays }),
  deleteData: (roomId: string, participantId: string, what: "transcript" | "room") =>
    call<void>(API.deleteData(roomId), { participantId, what }),
  /** Room JSON for download; the join key rides the header, never the URL. */
  exportData: async (roomId: string): Promise<Blob> => {
    const res = await fetch(`${API.exportData(roomId)}?${who(roomId)}`, { headers: authHeaders(API.exportData(roomId)) });
    if (!res.ok) throw new Error("Couldn't export the room");
    return res.blob();
  },
  // docs/recap.md (#121): what the meeting left behind — members only, key in the header.
  recap: (roomId: string) =>
    getJson<Recap>(`${API.recap(roomId)}?format=json&${who(roomId)}`),
  recapMarkdown: async (roomId: string): Promise<string> => {
    const res = await fetch(`${API.recap(roomId)}?format=md&${who(roomId)}`, { headers: authHeaders(API.recap(roomId)) });
    if (!res.ok) throw new Error("Couldn't get the recap");
    return res.text();
  },
  /** Host only: every todo becomes a GitHub issue in `repo` ("owner/name"); already-exported come back created:false. */
  exportGithubIssues: (roomId: string, participantId: string, repo: string) =>
    call<{ issues: ExportedIssue[] }>(API.exportGithubIssues(roomId), { participantId, repo }),
  /** #122: join the launch list; 204 even when the email is already on it. */
  waitlist: (email: string) => call<void>(API.waitlist, { email }),
  // docs/accounts-signin.md (#94): optional accounts; the session is an httpOnly cookie
  // (same-origin fetches send it automatically). Nothing offered = sign-in is off, hide it all.
  authProviders: () => getJson<AuthOptions>(API.authProviders),
  /** Emails a link that creates the account or sets a new password (always succeeds, whether or not there is an account). */
  emailLink: (email: string, returnTo: string) => call<void>(API.emailLink, { email, returnTo }),
  /** What the page behind an emailed link shows; throws when the link is used or expired. */
  checkLink: (token: string) => getJson<{ email: string; newAccount: boolean; returnTo: string }>(`${API.password}?token=${encodeURIComponent(token)}`),
  setPassword: (token: string, password: string, name?: string) => call<void>(API.password, { token, password, name }),
  login: (email: string, password: string) => call<void>(API.login, { email, password }),
  /** Passkey ceremonies: the JSON goes to and from @simplewebauthn/browser (src/features/auth/passkey.ts). */
  passkeyOptions: () => call<unknown>(API.passkeyOptions, {}),
  passkeyLogin: (response: unknown) => call<void>(API.passkeyLogin, { response }),
  myPasskeys: () => getJson<{ passkeys: PasskeySummary[] }>(API.myPasskeys),
  myPasskeyOptions: () => call<unknown>(API.myPasskeyOptions, {}),
  addPasskey: (response: unknown, name?: string) => call<PasskeySummary>(API.myPasskeys, { response, name }),
  removePasskey: (id: string) => call<void>(API.removePasskey(id), {}),
  /** The signed-in User, or null when this browser has no session (401). */
  me: async (): Promise<User | null> => {
    const res = await fetch(API.me);
    return res.ok ? (res.json() as Promise<User>) : null;
  },
  myRooms: () => getJson<{ rooms: MyRoom[] }>(API.myRooms),
  /** #236: signed in after joining as a guest: link this person to the account (use linkSignedIn, which saves the new key). */
  link: (roomId: string, participantId: string) => call<{ participantId: ParticipantId; key: string }>(API.link(roomId), { participantId }),
  /** #236: the marketing site's pages (pricing for the trial line); each one absent when not configured. */
  links: () => getJson<SiteLinks>(API.links),
  /** Your join key for a room you joined signed in, on any device — store it like a join reply. */
  myKey: (roomId: string) => call<{ participantId: ParticipantId; key: string }>(API.myKey(roomId), {}),
  logout: () => call<void>(API.logout, {}),
  /** Deletes the account (rooms keep the person as a guest) and signs out. */
  deleteAccount: () => call<void>(API.me, { delete: true }),
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: authHeaders(url) });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw Object.assign(new Error(err.error ?? `HTTP ${res.status}`), { status: res.status });
  }
  return res.json();
}

/** The member a GET is for: the server checks the key in the header against this id (recap, export). */
const who = (roomId: string) => `participantId=${encodeURIComponent(loadIdentity(roomId)?.participantId ?? "")}`;

export interface Identity { participantId: string; name: string; key?: string }
const key = (roomId: string) => `overhear:${roomId}`;

export function loadIdentity(roomId: string): Identity | null {
  try { return JSON.parse(localStorage.getItem(key(roomId)) ?? "null"); } catch { return null; }
}
export function saveIdentity(roomId: string, id: Identity): void {
  localStorage.setItem(key(roomId), JSON.stringify(id));
}
export const lastName = () => localStorage.getItem("overhear:name") ?? "";
export const rememberName = (name: string) => localStorage.setItem("overhear:name", name);

/** #236: links this browser's guest in the room to the signed-in account and keeps the account's key, which replaces
 * the guest one. Does nothing without a saved identity; throws what the server said (401, 409). */
export async function linkSignedIn(roomId: string): Promise<void> {
  const mine = loadIdentity(roomId);
  if (!mine?.key) return;
  const { key: k } = await api.link(roomId, mine.participantId);
  saveIdentity(roomId, { ...mine, key: k });
}

/** Join a room and remember who this browser is in it. */
export async function joinRoom(roomId: string, name: string): Promise<string> {
  const p = await api.join(roomId, name);
  rememberName(p.name);
  saveIdentity(roomId, { participantId: p.id, name: p.name, key: p.key });
  return p.id;
}
