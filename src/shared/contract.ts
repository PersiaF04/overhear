// The contract between the room server (server/) and the web UI (src/).
// Both sides import from here; change it only in its own PR, before any code that uses the change.

export type ParticipantId = string;

/** Someone in the room. Each person's browser transcribes their own mic, so speaker = participant. */
export interface Participant {
  id: ParticipantId;
  name: string;
  /** CSS colour used for their transcript lines and cursor. */
  color: string;
  /** #104: "shared-mic-speaker" = a voice voice/shared_mic.py heard ("Speaker N"); absent = a person. */
  kind?: "person" | "shared-mic-speaker";
  /** #104: on a shared-mic speaker, the person who said "That's me": its lines are theirs (docs/shared-mic.md). */
  claimedBy?: ParticipantId;
  listening: boolean;
  /** Muted voices stay in the transcript, but the agents ignore everything they say. */
  muted: boolean;
  joinedAt: number;
  /** #119: when they accepted "This room turns what you say into text and notes" (docs/privacy.md).
   * Absent = not yet: they can see the room but can't start listening or post lines (403). */
  consentedAt?: number;
  /** #163: when they agreed to have their voice matched ("That's me"), separate from consentedAt. Set by their first claim. */
  voiceConsentAt?: number;
  /** #94: set when they joined while signed in (User.id). Absent = a guest, who is just as welcome. */
  userId?: string;
}

/** #94: someone signed in with GitHub, Google, a password or a passkey (docs/accounts-signin.md). Optional: guests join by link without one. */
export interface User {
  /** Overhear's own opaque id, not the provider's. */
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  /** This account can sign in with email and password. */
  hasPassword?: boolean;
}

/** #94: the sign-in providers this server can offer (only those configured from env). */
export type AuthProvider = "github" | "google";

/** GET /api/auth/providers: the sign-in methods this server offers. Nothing offered = sign-in is off: hide every control. */
export interface AuthOptions {
  providers: AuthProvider[];
  /** Email and password (sign-up and reset by an emailed link). */
  email?: boolean;
  /** Passkeys (WebAuthn): sign in with one; signed-in people can add them. */
  passkeys?: boolean;
}

/** One passkey on your account (GET /api/me/passkeys). Never includes the key itself. */
export interface PasskeySummary {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt?: number;
}

/** Password length (NIST 800-63B): no other composition rules; known-breached passwords are refused. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** #94: one entry of GET /api/me/rooms: a room you hosted or joined while signed in. */
export interface MyRoom {
  roomId: string;
  title: string;
  participantId: ParticipantId;
  /** You are its host now. */
  host: boolean;
  joinedAt: number;
  lastActivityAt?: number;
}

/** One finished line of speech (interim results stay in the browser). */
export interface Utterance {
  id: string;
  speakerId: ParticipantId;
  speakerName: string;
  text: string;
  at: number;
  /** True when the line steers the agents: it starts with one of AGENT_NAMES ("Helper, ...", "hey engineer ..."), #211. */
  directive: boolean;
  /** True while the speaker is muted: shown greyed, never seen by the agents. */
  ignored: boolean;
  /** #104: the shared-mic speaker that heard it, when the line was moved to the person who claimed that voice. */
  voiceId?: ParticipantId;
}

/** flag: the team disagrees, talks past each other or sounds unsure; names both sides and a next step. */
export type NoteKind = "idea" | "decision" | "question" | "todo" | "flag";

/** A Granola-style note the agents keep from the conversation. */
export interface Note {
  id: string;
  kind: NoteKind;
  text: string;
  /** Name of the person the point came from, when known. */
  by?: string;
  at: number;
  /** Set by people in the room; absent means "normal". Lists show high first. */
  priority?: "high" | "normal" | "low";
  /** Name of the last person who edited it, when someone has. */
  editedBy?: string;
  /** #121: where this note was exported, e.g. the GitHub issue URL made from a todo. Set once; never exported twice. */
  exported?: { github?: string };
}

/**
 * An Excalidraw element skeleton (the input of convertToExcalidrawElements).
 * Kept loose on purpose: the UI passes it straight to Excalidraw.
 */
export interface SkeletonElement {
  type: "rectangle" | "ellipse" | "diamond" | "text" | "arrow" | "line";
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  text?: string;
  label?: { text: string };
  start?: { id: string };
  end?: { id: string };
  strokeColor?: string;
  backgroundColor?: string;
  fontSize?: number;
  [extra: string]: unknown;
}

/** build (#213): "Engineer, build it" asks to start a build. No elements; approving it (by the room's approval rule) starts
 * the same build as the "Build it" button, from agentId "engineer", whose AgentStatus says why when the room can't build. */
export type ProposalKind = "mockup" | "architecture" | "flow" | "notes" | "build";
export type ProposalStatus = "pending" | "approved" | "rejected" | "superseded";
export type Vote = "approve" | "reject";

/** A change an agent wants to make. Nothing lands on the shared canvas until it is approved. */
export interface Proposal {
  id: string;
  agentId: string;
  kind: ProposalKind;
  title: string;
  /** One or two plain sentences for the approval card. */
  summary: string;
  /** Elements to add to the shared canvas, in canvas coordinates. */
  elements: SkeletonElement[];
  /** Notes to add when approved. */
  notes: Note[];
  /** The transcript lines this proposal is based on, for the "what was said" context on the card. */
  basedOn: string[];
  /** #93: set when this proposal changes an approved drawing (a Drawing id) instead of adding a new one.
   * Approving replaces that drawing's elements in place; `elements` are the whole new version. */
  revises?: string;
  /** #93: with `revises`, the drawing's elements when this was proposed: the "before" on the approval card. */
  before?: SkeletonElement[];
  status: ProposalStatus;
  votes: Record<ParticipantId, Vote>;
  createdAt: number;
}

export type AgentState = "idle" | "listening" | "thinking" | "drawing" | "waiting" | "interrupted";

/** One agent in the swarm, shown in the agents strip. */
export interface AgentStatus {
  id: string;
  name: string;
  role: string;
  state: AgentState;
  /** What it is doing now, in a few words. */
  task?: string;
  updatedAt: number;
  /** Its recent activity, newest last (at most 20): what it did and why, in plain words. */
  log?: { at: number; text: string }[];
}

/** host: only the host's vote decides. everyone: every listening participant must approve. */
export type ApprovalMode = "host" | "everyone";
/** #223: which pipeline a room runs. "ai" is today's; "lean" swaps in deterministic engines and cheaper models (docs/lean-mode.md). */
export type EngineMode = "ai" | "lean";

export type BuildStatus = "idle" | "building" | "deploying" | "live" | "failed";

/** The four plain-language steps of a build, in order. */
export type BuildStage = "reading" | "writing" | "checking" | "publishing";

/** "Change something…": a request to change the app, typed or said while it builds or once it is live. */
export interface BuildChange {
  id: string;
  /** Name of the person who asked. */
  by: string;
  text: string;
  at: number;
  /** suggested: waiting for the host (non-host asks). queued: will apply after the current step. */
  status: "suggested" | "queued" | "applying" | "applied" | "rejected" | "failed";
}

/** One live version of the app; the newest is last. Undo goes back one. */
export interface BuildVersion {
  n: number;
  url: string;
  at: number;
  /** The change that made this version; absent for the first build. */
  change?: string;
}

/** "Build it": the approved designs and notes become a sample web app, deployed to Vercel. */
/** page: one web page (the default). oneshot: a page plus its own saved, shared data backend (docs/one-shot.md). */
export type BuildMode = "page" | "oneshot";

export interface BuildState {
  /** What kind of app this build makes; absent means "page". */
  mode?: BuildMode;
  /** One shot only: the data collections the app uses so far, with item counts, for "What it saves". */
  data?: { collection: string; count: number }[];
  /** Which of the four steps is running (absent when idle). */
  stage?: BuildStage;
  /** Titles of the approved designs and decisions this build reads from, for "Reading your ideas". */
  inputs?: string[];
  /** Bumped as the app is written; fetch GET /api/rooms/:id/build/preview (text/html) when it changes. */
  previewRev?: number;
  changes?: BuildChange[];
  versions?: BuildVersion[];
  status: BuildStatus;
  /** What the builder is doing now, in a few words. */
  step?: string;
  /** Public URL of the deployed sample app once live. */
  url?: string;
  error?: string;
  startedAt?: number;
  /** The brief handed to the builder (and to the swarm for a full build). */
  brief?: string;
  /** "Save to GitHub": URL of the private repo holding the built app, once saved. */
  repo?: string;
  /** True while the built app is being saved to a new GitHub repo. */
  repoSaving?: boolean;
  repoError?: string;
}

/** The whole room, sent to every browser on every change. */
// Bring your own accounts (#52, docs/accounts.md). Secrets stay on the server: RoomState only says what is connected.
export type AccountKind = "vercel" | "github" | "anthropic";
export interface ConnectedAccount {
  /** Who the token belongs to, as the service reports it ("persia3", "PersiaF04"); "API key" when it can't say. */
  who: string;
  at: number;
}
/** A key the built app may use (One shot). Only its name and the one site it may be sent to are public. */
export interface AppKey {
  /** Upper-case letters, digits and _ (e.g. OPENAI_API_KEY). */
  name: string;
  /** The only host the server will send it to, e.g. "api.openai.com". */
  host: string;
  /** How it is sent: "bearer" = Authorization: Bearer <key>; otherwise the header name, e.g. "x-api-key". */
  header: string;
  at: number;
}
export interface AccountsState {
  /** Connected by the host for this room; used instead of the server's own. */
  vercel?: ConnectedAccount;
  github?: ConnectedAccount;
  anthropic?: ConnectedAccount;
  appKeys: AppKey[];
  /** What the server can do when the room connects nothing (its owner's accounts). false = that feature needs a connection. */
  serverDefaults: { vercel: boolean; github: boolean; builder: boolean };
}

/** #93: an approved drawing on the shared canvas, which can evolve through later proposals (docs/evolving-drawings.md). */
export interface Drawing {
  /** Stable for the drawing's whole life, e.g. "d1". */
  id: string;
  title: string;
  kind: ProposalKind;
  agentId: string;
  /** The ids of its elements on the canvas (room.canvas). */
  elementIds: string[];
  /** 1 when first approved, +1 per approved revision. */
  version: number;
  /** The proposal that set the current version. */
  proposalId: string;
  updatedAt: number;
}

/** #92: a map of an existing repo as nodes and edges (docs/existing-repo.md). */
export interface RepoMap {
  nodes: { id: string; kind: "service" | "module" | "datastore" | "external" | "screen"; label: string; path?: string }[];
  edges: { from: string; to: string; label?: string }[];
  /** Main languages, most used first, e.g. ["TypeScript", "Python"]. */
  languages: string[];
  /** Files where the code starts, e.g. ["server/index.ts", "src/main.tsx"]. */
  entryPoints: string[];
}

/** #92: the existing repo brought into the room. Never holds a token or file contents. */
export interface RoomRepo {
  /** As pasted, e.g. "https://github.com/PersiaF04/overhear". */
  url: string;
  /** "owner/name". */
  fullName: string;
  branch: string;
  status: "reading" | "ready" | "failed";
  /** Plain words, e.g. "This repo is private: connect GitHub in Accounts first". */
  error?: string;
  /** Two or three plain sentences on what the code is and how it is built. */
  summary?: string;
  map?: RepoMap;
  at: number;
}

/** #120: what the room has spent so far, and its caps (docs/usage.md). Chars stand in for tokens (about 4 chars a token). */
export interface RoomUsage {
  /** Model calls of any kind: agent turns, builds, changes, repo mapping. */
  runs: number;
  /** "Build it" presses that started. */
  builds: number;
  /** "Change something…" requests that started applying. */
  changes: number;
  /** Characters sent to and received from the model. */
  inputChars: number;
  outputChars: number;
  /** #236: seconds while anyone in the room was listening (not wall-clock). Absent on older servers. */
  listenedSeconds?: number;
  /** The caps in force for this room (server default, lowered by the host, or raised by the room's own Anthropic key). */
  limits: { runs: number; builds: number };
  /** #236: the free-trial caps, present only while they apply to this room (a trial room, the server's
   * OVERHEAR_TRIAL_LIMITS on, nobody signed in has joined). Past them: TRIAL_LIMIT_MESSAGE, with SiteLinks.pricing. */
  trial?: { listenSeconds: number; builds: number; changes: number };
  /** Set once a cap is hit: builds and changes are refused and the agents stop.
   * "trial" (#236): the trial's listening time is used up, so listening and new lines are refused too. */
  capped?: "runs" | "builds" | "trial";
  /** #226: the same spend split by who called, the room's mode and the model, for the lean/full comparison
   * (docs/usage.md). Absent until the first call or gate skip. */
  byAgent?: UsageLine[];
}

/** #226: what one caller used in one mode on one model. Calls that failed with nothing billed count in RoomUsage.runs only. */
export interface UsageLine {
  /** An agent id ("scribe", "sketcher", "architect"), or "build", "edit", "recap", "repo", "other". */
  agent: string;
  engine: EngineMode;
  /** The model the API reported, e.g. "claude-haiku-5-5". Absent when none did: the claude CLI, or gate skips only. */
  model?: string;
  runs: number;
  /** #227: lean batch runs the gate skipped (no model call). */
  skipped: number;
  inputChars: number;
  outputChars: number;
  /** Reported by the Anthropic API (0 on the claude CLI). inputTokens excludes the cache reads and writes. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** #236: a "trial" room was started by someone not signed in, with no paid plan; "paid" is for the plans to come (#220).
 * Absent: neither, so trial limits never apply (signed-in creators, older rooms). */
export type RoomTier = "trial" | "paid";

/** #236: the one plain line a room shows (and the 429 says) when a free-trial limit is reached and nobody in the
 * room is signed in yet: signing in raises the room's caps (server/trial.ts signedInTrial). */
export const TRIAL_LIMIT_MESSAGE = "Free trial limit reached. Sign in to keep going.";
/** The same, once someone signed in is in the room: its caps are already raised, so signing in adds nothing more. */
export const TRIAL_LIMIT_SIGNED_IN_MESSAGE = "This room has used its free trial, including the extra for signing in.";

/** #236: links on the marketing site, from the server's env (docs/usage.md). Absent = not configured: hide that link. */
export interface SiteLinks {
  site?: string;
  pricing?: string;
  terms?: string;
  privacy?: string;
  refund?: string;
}

/** #121: what the meeting left behind, for the recap page and exports (docs/recap.md). Built from RoomState. */
export interface Recap {
  roomId: string;
  title: string;
  /** YYYY-MM-DD of the first transcript line (today when nothing was said). */
  date: string;
  /** Names of everyone who joined, in join order. */
  people: string[];
  decisions: Note[];
  /** High priority first, then normal, then low. */
  todos: Note[];
  /** Open questions. */
  questions: Note[];
  ideas: Note[];
  /** Disagreements the agents flagged. */
  flags: Note[];
  /** Approved drawings and their current version. */
  drawings: { id: string; title: string; version: number }[];
  /** The built app, once it has a link. */
  app?: { url: string; versions: BuildVersion[] };
  /** Two to four model-written sentences; absent when the model is unavailable. Cached per room version. */
  summary?: string;
  /** The RoomState.version this recap was made from. */
  version: number;
}

/** #121: one todo after "Export to GitHub issues". created false = it was already exported; url is the existing issue. */
export interface ExportedIssue { noteId: string; url: string; created: boolean }

/** #95: one thing a room of the team decided, planned or imagined, from team memory (docs/team-memory.md). Note text only, never transcript. */
export interface MemoryEntry {
  /** The Decision, Todo or Idea node's id. */
  id: string;
  kind: "decision" | "todo" | "idea";
  text: string;
  /** When the note was made. */
  at: number;
  /** The room it came from: its id and title. */
  room: { id: string; title: string };
  /** What it is about: labels of the repo parts (RepoMap nodes) and repos ("owner/name") it names. */
  about: string[];
}

/** #95: GET API.teamMemory: what the team decided before, newest first (at most 50). */
export interface TeamMemory {
  team: string;
  /** The ?about= asked for (a part's label or "owner/name"); absent = everything the team remembers. */
  about?: string;
  entries: MemoryEntry[];
}

export interface RoomState {
  id: string;
  title: string;
  hostId: ParticipantId | null;
  approvalMode: ApprovalMode;
  participants: Participant[];
  transcript: Utterance[];
  notes: Note[];
  /** Approved elements: the shared canvas. */
  canvas: SkeletonElement[];
  /** #93: which canvas elements make up which drawing. Absent on older servers. */
  drawings?: Drawing[];
  proposals: Proposal[];
  agents: AgentStatus[];
  build: BuildState;
  /** Absent on servers older than #52. */
  accounts?: AccountsState;
  /** #92: the existing repo this room works on, if the host added one. */
  repo?: RoomRepo;
  /** #120: usage counters and caps. Absent on older servers. */
  usage?: RoomUsage;
  /** #236: set when the room is created; absent = today's behaviour (see RoomTier). */
  tier?: RoomTier;
  /** #119: the room and everything in it is deleted after this many days without activity (docs/privacy.md).
   * Starts at the server's OVERHEAR_RETENTION_DAYS (default 30); the host can lower it, never raise it. */
  retentionDays?: number;
  /** #119: last time anything happened in the room; the retention clock counts from here. */
  lastActivityAt?: number;
  /** #163: the host lets the shared mic match voices and people claim them ("That's me"). Absent or false = off (the default):
   * the shared mic only separates speakers, keeps no voice embeddings, and claims are refused (docs/privacy.md). */
  voiceMatching?: boolean;
  /** #224: the host's choice of pipeline. Absent = the server's default (OVERHEAR_ENGINE, "ai" unless set).
   * Browsers always get it filled in with the engine the room runs, so a lean room can label lines by session. */
  engine?: EngineMode;
  /** Increments on every change. */
  version: number;
}

// HTTP API. All bodies are JSON. Errors: { error: string } with a 4xx status.
export const API = {
  /** POST {title?} -> { roomId } */
  createRoom: "/api/rooms",
  /** GET -> RoomState */
  room: (roomId: string) => `/api/rooms/${roomId}`,
  /** POST { name, kind? } -> Participant. The first to join is the host. kind: see Participant.kind (#104).
   * #94: signed in (session cookie), the participant gets userId; if you already joined this room signed in,
   * you get that same participant and key back instead of a second you. */
  join: (roomId: string) => `/api/rooms/${roomId}/join`,
  /** POST { participantId } (with that person's key) -> { participantId, key }: someone who joined as a guest and then
   * signed in becomes linked to their account, as if they had joined signed in, so the trial caps go up (#236). The key
   * is replaced by the account's: save it. 401 not signed in; 409 the account already has another person in this room. */
  link: (roomId: string) => `/api/rooms/${roomId}/link`,
  /** POST { participantId, listening } -> 204. #236: 429 TRIAL_LIMIT_MESSAGE to start listening once usage.capped is "trial". */
  listening: (roomId: string) => `/api/rooms/${roomId}/listening`,
  /** POST { participantId, text } -> Utterance. #236: 429 TRIAL_LIMIT_MESSAGE once usage.capped is "trial". */
  utterance: (roomId: string) => `/api/rooms/${roomId}/utterances`,
  /** POST { participantId, vote } -> Proposal */
  vote: (roomId: string, proposalId: string) => `/api/rooms/${roomId}/proposals/${proposalId}/vote`,
  /** POST { participantId, approvalMode } -> 204 (host only) */
  settings: (roomId: string) => `/api/rooms/${roomId}/settings`,
  /** POST { participantId } -> 202: ask the agents to look at the conversation now. */
  nudge: (roomId: string) => `/api/rooms/${roomId}/nudge`,
  /** POST { script: "demo" } -> 202: play a recorded conversation into the room (demo fallback).
   * #224: { script, engine: EngineMode, participantId } first sets the room's engine (host only: 403 otherwise; 400 for a bad value). */
  replay: (roomId: string) => `/api/rooms/${roomId}/replay`,
  /** POST { participantId, targetId, muted } -> 204. Anyone can mute themselves; the host can mute anyone. */
  mute: (roomId: string) => `/api/rooms/${roomId}/mute`,
  /** POST { participantId } -> 202 (host only): build and deploy a sample app from the approved designs. */
  build: (roomId: string) => `/api/rooms/${roomId}/build`,
  /** POST { participantId } -> 202 (host only): save the live built app to a new private GitHub repo.
   * 409 unless the build is live or while a save runs; 501 if no GitHub saver is configured. */
  saveRepo: (roomId: string) => `/api/rooms/${roomId}/build/github`,
  /** POST { participantId, kind: AccountKind, token } -> 200 ConnectedAccount (host only). The server checks the token with the
   * service first: 400 { error } in plain words if it is wrong. POST { participantId, kind, remove: true } -> 204 disconnects. */
  accounts: (roomId: string) => `/api/rooms/${roomId}/accounts`,
  /** POST { participantId, name, host, header?, value } -> 200 AppKey (host only; header defaults to "bearer").
   * POST { participantId, name, remove: true } -> 204. Built apps call it via window.secrets (docs/accounts.md). */
  appKeys: (roomId: string) => `/api/rooms/${roomId}/appkeys`,
  /** POST { participantId, url } -> 202 (host only): read a GitHub repo and map it; RoomState.repo shows progress.
   * 400 { error } for a URL that isn't a GitHub repo. POST { participantId, remove: true } -> 204 clears it. */
  repo: (roomId: string) => `/api/rooms/${roomId}/repo`,
  /** POST { participantId, runs?, builds? } -> 200 RoomUsage (host only, #120): lower the room's caps.
   * Never above the server's max (higher with the room's own Anthropic key); 400 { error } in plain words otherwise. */
  limits: (roomId: string) => `/api/rooms/${roomId}/limits`,
  /** #121, members only: GET ?participantId=&format=json|md with the x-overhear-key header -> Recap (json, the default)
   * or text/markdown. 403 for someone not in the room. */
  recap: (roomId: string) => `/api/rooms/${roomId}/recap`,
  /** #121: POST { participantId, repo: "owner/name", todoIds? } -> 200 { issues: ExportedIssue[] } (host only).
   * One GitHub issue per todo (all todos when todoIds is absent), with the room's GitHub connection; a todo already
   * exported is not created again. 400 "Connect GitHub in Accounts first" without one; 502 { error } if GitHub refuses. */
  exportGithubIssues: (roomId: string) => `/api/rooms/${roomId}/export/github-issues`,
  /** POST { participantId, voiceConsent: true } -> 200 Participant (the speaker, with claimedBy): "That's me" on a shared-mic speaker (#104).
   * Its past lines and every later one become the claimer's. 400 if either side is the wrong kind, or without voiceConsent: true
   * (#163, plain-words error; the first claim sets the claimer's voiceConsentAt); 403 while RoomState.voiceMatching is off;
   * 409 if someone else has claimed it. POST { participantId, remove: true } -> 204 (the claimer or the host) gives the lines back. */
  claimSpeaker: (roomId: string, speakerId: string) => `/api/rooms/${roomId}/speakers/${speakerId}/claim`,
  /** #119 POST { participantId } -> 204: this person accepts that the room turns speech into text. Needed before
   * listening or utterances (403 "accept ... first" without it). Anyone in the room, for themselves only. */
  consent: (roomId: string) => `/api/rooms/${roomId}/consent`,
  /** #163 POST { participantId, on: boolean } -> 204 (host only): turns voice matching (RoomState.voiceMatching) on or off.
   * Turning it off also undoes every claim, so each voice's lines go back to "Speaker N". */
  voiceMatching: (roomId: string) => `/api/rooms/${roomId}/voice-matching`,
  /** #119 POST { participantId, retentionDays } -> 204 (host only). Whole days, 1..the server's limit; 400 otherwise. */
  privacy: (roomId: string) => `/api/rooms/${roomId}/privacy`,
  /** #224 POST { participantId, engine: EngineMode } -> 204 (host only, 403 otherwise): sets RoomState.engine. 400 for any other value. */
  engine: (roomId: string) => `/api/rooms/${roomId}/engine`,
  /** #119 POST { participantId, what: "transcript" | "room" } -> 204 (host only).
   * transcript: wipes every line said (notes and proposals stay, their basedOn is emptied).
   * room: deletes the whole room from memory and disk; open event streams get event "deleted" and close, then 404. */
  deleteData: (roomId: string) => `/api/rooms/${roomId}/delete`,
  /** #119 GET ?participantId=...&key=... (or the x-overhear-key header) -> RoomState as a JSON download (members only, 403 otherwise).
   * Never includes join keys or account tokens. */
  exportData: (roomId: string) => `/api/rooms/${roomId}/export`,
  /** #94 GET -> AuthOptions. Nothing offered (no providers, no email, no passkeys) = sign-in is off: hide every sign-in control. */
  authProviders: "/api/auth/providers",
  /** #94 GET ?returnTo=/r/abcde -> 302 to the provider (a full-page navigation, not fetch). returnTo: a path on this site, default "/". */
  authStart: (provider: AuthProvider) => `/api/auth/${provider}/start`,
  /** #94 GET: the provider sends the browser here. Sets the session cookie and 302s back to returnTo;
   * on any failure (refused, state mismatch, provider down) 302s to returnTo with ?signin=failed and no cookie. */
  authCallback: (provider: AuthProvider) => `/api/auth/${provider}/callback`,
  /** #94 POST -> 204: signs out this browser (clears the session cookie). */
  logout: "/api/auth/logout",
  /** #94 GET -> 200 User, or 401 when not signed in. POST { delete: true } -> 204 deletes the account and signs out
   * (rooms keep the person, unlinked). The session is an httpOnly cookie, so fetch needs credentials: "same-origin". */
  me: "/api/me",
  /** #94 GET -> { rooms: MyRoom[] } (newest first), 401 when not signed in. */
  myRooms: "/api/me/rooms",
  /** #94 POST -> { participantId, key }: your join key for a room you joined while signed in, on any device;
   * store it like a join reply. 401 when not signed in, 404 if you haven't joined that room signed in. */
  myKey: (roomId: string) => `/api/me/rooms/${roomId}/key`,
  /** POST { email, returnTo? } -> 204, always (whether or not there is an account: no one can probe for emails), 429 { error } when
   * asked too often. Emails a link to <PUBLIC_URL>/account/password?token=...: it creates the account, or sets a new password. */
  emailLink: "/api/auth/email",
  /** GET ?token= -> { email, newAccount, returnTo } for the page behind the link; 400 { error } when it is used, expired or changed.
   * POST { token, password, name? } -> 204 and the session cookie: sets the password, verifies the email and signs out every
   * other device. 400 { error } in plain words (too short, found in a data breach, expired link). Each link works once. */
  password: "/api/auth/password",
  /** POST { email, password } -> 204 and the session cookie. 401 { error } (the same for an unknown email and a wrong password),
   * 429 { error } after too many tries. */
  login: "/api/auth/login",
  /** POST -> PublicKeyCredentialRequestOptionsJSON (and a short-lived challenge cookie): pass it to startAuthentication(). */
  passkeyOptions: "/api/auth/passkey/options",
  /** POST { response } (what startAuthentication() returned) -> 204 and the session cookie; 401 { error } if it doesn't check out. */
  passkeyLogin: "/api/auth/passkey",
  /** GET -> { passkeys: PasskeySummary[] }. POST { response, name? } (what startRegistration() returned) -> 200 PasskeySummary. 401 when not signed in. */
  myPasskeys: "/api/me/passkeys",
  /** POST -> PublicKeyCredentialCreationOptionsJSON for startRegistration(). Signed in only. */
  myPasskeyOptions: "/api/me/passkeys/options",
  /** POST -> 204: removes that passkey. 404 if it isn't yours. */
  removePasskey: (id: string) => `/api/me/passkeys/${encodeURIComponent(id)}/delete`,
  /** #122 POST { email, note? } with content-type: application/json (415 otherwise) -> 204 (also 204 if already on the list). email max 254 chars, note max 280.
   * 400 { error } in plain words for a bad email or note; 429 { error } after 5 sign-ups an hour from one IP. */
  waitlist: "/api/waitlist",
  /** #95 GET ?about=<part label | owner/name> -> TeamMemory: what this team decided before, in which room and when.
   * Until accounts carry teams (#94), the team is the server's OVERHEAR_TEAM (docs/team-memory.md); 404 for any other team.
   * Needs the x-overhear-team-key header equal to OVERHEAR_TEAM_KEY (403 otherwise); 404 while either is unset. */
  teamMemory: (team: string) => `/api/teams/${encodeURIComponent(team)}/memory`,
  /** #236 GET -> SiteLinks: pricing and legal pages (Terms, Privacy, Refund) for the footer and the trial line. No sign-in needed. */
  links: "/api/links",
  /** GET, Server-Sent Events: event "state" with a RoomState on connect and on every change;
   * event "deleted" (#119) just before the server closes the stream because the room was deleted. */
  events: (roomId: string) => `/api/rooms/${roomId}/events`,
} as const;

/** Lines that start with these words steer the agents. */
export const DIRECTIVE_PREFIX = /^\s*(hey\s+)?helper\b[\s,:-]*/i;

export function isDirective(text: string): boolean {
  return DIRECTIVE_PREFIX.test(text);
}

/** #211: who a spoken line can address. Fixed names, not renamable: dictionary words with different stress
 * (HEL-per vs en-gi-NEER) so speech-to-text keeps them apart. Add a role (e.g. "researcher") as one more row. */
export type AgentRole = "helper" | "engineer";

export interface AgentName {
  role: AgentRole;
  /** The name to show and say, e.g. "Engineer". */
  name: string;
  /** What it does, in a few words, for chips and hints. */
  does: string;
  /** Lower-case first words that address it (plurals and possessives too); "hey" before any of them is fine. */
  variants: readonly string[];
}

export const AGENT_NAMES: readonly AgentName[] = [
  { role: "helper", name: "Helper", does: "Draws mockups and diagrams", variants: ["helper", "helpers", "helper's"] },
  { role: "engineer", name: "Engineer", does: "Builds, changes and deploys the app", variants: ["engineer", "engineers", "engineer's", "engineers'"] },
];

/** The name a line starts with ("Engineer, …", "hey helper …"), or undefined. A name later in the sentence never counts. */
export function addressedTo(text: string): AgentName | undefined {
  const word = /^\s*(?:hey[\s,]+)?([a-z'’]+)/i.exec(text)?.[1].toLowerCase().replace(/’/g, "'");
  return word ? AGENT_NAMES.find((a) => a.variants.includes(word)) : undefined;
}
