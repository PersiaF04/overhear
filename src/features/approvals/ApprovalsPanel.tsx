// Build requests waiting for a decision, plus the last few decisions. Drawings skip this: they land as people talk.
import { useState } from "react";
import { api } from "../../lib/api.ts";
import type { ApprovalMode, Participant, Proposal, RoomState, Vote } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";
import { BeforeAfter, ProposalPreview } from "./ProposalPreview.tsx";

/** Who decides, mirroring the server: the host, or every listening participant (host when nobody listens). */
function voters(room: RoomState): Participant[] {
  const listening = room.participants.filter((p) => p.listening);
  if (room.approvalMode === "host" || listening.length === 0) return room.participants.filter((p) => p.id === room.hostId);
  return listening;
}

export function ApprovalsPanel({ room, me }: PanelProps) {
  const byNewest = room.proposals.filter((p) => p.kind === "build").sort((a, b) => b.createdAt - a.createdAt);
  const pending = byNewest.filter((p) => p.status === "pending");
  const decided = byNewest.filter((p) => p.status === "approved" || p.status === "rejected").slice(0, 3);
  const isHost = !!me && me.id === room.hostId;
  return (
    <section>
      <div className="flex items-center justify-between gap-2 pr-4">
        <h2 className="panel-title">Build requests</h2>
        {isHost && <ModeToggle room={room} me={me} />}
      </div>
      {pending.length === 0 && (
        <p className="px-4 text-sm text-muted">Drawings go straight onto the canvas as you talk. Say "Engineer, build it" and the build waits here for a yes or no.</p>
      )}
      <ul className="flex flex-col gap-3 px-4 pb-4">
        {pending.map((p) => <li key={p.id}><ProposalCard proposal={p} room={room} me={me} /></li>)}
      </ul>
      {decided.length > 0 && (
        <ul className="border-t border-line px-4 py-2">
          {decided.map((p) => <DecidedRow key={p.id} proposal={p} room={room} />)}
        </ul>
      )}
    </section>
  );
}

function ModeToggle({ room, me }: { room: RoomState; me: Participant }) {
  const set = (mode: ApprovalMode) => { if (mode !== room.approvalMode) void api.settings(room.id, me.id, mode).catch(() => {}); };
  const opt = (mode: ApprovalMode, label: string) => (
    <button type="button" aria-pressed={room.approvalMode === mode} onClick={() => set(mode)}
      className={`h-7 px-2 text-[12px] whitespace-nowrap ${room.approvalMode === mode ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>{label}</button>
  );
  return (
    <div role="group" aria-label="Who decides" className="mt-2 flex overflow-hidden rounded-sm border border-line">
      {opt("host", "Host decides")}{opt("everyone", "Everyone decides")}
    </div>
  );
}

const agentName = (room: RoomState, id: string) => room.agents.find((a) => a.id === id)?.name ?? id;

function ProposalCard({ proposal: p, room, me }: { proposal: Proposal; room: RoomState; me: Participant | null }) {
  const [busy, setBusy] = useState<Vote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const who = voters(room);
  const canVote = !!me && who.some((v) => v.id === me.id);
  const mine = me ? p.votes[me.id] : undefined;
  const approvals = who.filter((v) => p.votes[v.id] === "approve").length;
  const waitingOn = who.filter((v) => !p.votes[v.id]).map((v) => v.name);
  // basedOn holds utterance ids or the lines' text; show the speaker when the line is still in the transcript.
  const said = p.basedOn.slice(0, 3).map((ref) => {
    const u = room.transcript.find((x) => x.id === ref || x.text === ref);
    return { key: ref, text: u?.text ?? ref, name: u?.speakerName, speakerId: u?.speakerId };
  });
  const colour = (speakerId?: string, name?: string) =>
    room.participants.find((x) => x.id === speakerId || x.name === name)?.color ?? "var(--color-ink)";
  const revised = p.revises ? room.drawings?.find((d) => d.id === p.revises) : undefined;

  async function cast(v: Vote) {
    if (!me || busy) return;
    setBusy(v); setError(null);
    try { await api.vote(room.id, p.id, me.id, v); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <article className="flex flex-col gap-2 rounded-md border border-line bg-panel p-3 shadow-xs">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-medium">{agentName(room, p.agentId)}</span>
        <span className="rounded-sm bg-ground px-1.5 text-muted">{p.kind}</span>
      </div>
      <h3 className="text-[15px] leading-[20px] font-semibold">
        {p.revises ? <>Updates {revised?.title ?? p.title}</> : p.title}
        {revised && <span className="ml-1.5 rounded-sm bg-ground px-1.5 text-[13px] font-normal text-muted">v{revised.version} → v{revised.version + 1}</span>}
      </h3>
      <p className="line-clamp-2 text-sm text-muted">{p.summary}</p>
      {said.length > 0 && (
        <div className="flex flex-col gap-1 border-l-2 border-line pl-2 text-sm">
          <span className="text-muted">What was said</span>
          {said.map((u) => (
            <p key={u.key} className="truncate" title={u.text}>
              {u.name && <span className="font-medium" style={{ color: colour(u.speakerId, u.name) }}>{u.name}: </span>}
              <q>{u.text}</q>
            </p>
          ))}
        </div>
      )}
      {p.revises && p.before ? <BeforeAfter proposal={p} /> : <ProposalPreview proposal={p} />}
      {room.approvalMode === "everyone" && who.length > 1 && (
        <p className="text-sm text-muted">
          <span className="font-medium text-ink">{approvals} of {who.length} approved</span>
          {waitingOn.length > 0 && <> · waiting on {waitingOn.join(", ")}</>}
        </p>
      )}
      {!canVote && room.approvalMode === "host" && (
        <p className="text-sm text-muted">Waiting for {who[0]?.name ?? "the host"} to decide</p>
      )}
      {mine && <p className="text-sm text-muted">You said {mine === "approve" ? "build it" : "don't build it"}.</p>}
      {/* Sticky so both choices stay in reach while the card is taller than the panel. */}
      <div className="sticky bottom-0 -mx-3 -mb-3 flex gap-2 rounded-b-md bg-panel p-3 pt-1">
        <button type="button" className="btn btn-air flex-1" disabled={!canVote || !!busy || mine === "approve"} onClick={() => cast("approve")}>
          {busy === "approve" ? "Starting…" : "Build it"}
        </button>
        <button type="button" className="btn flex-1" disabled={!canVote || !!busy || mine === "reject"} onClick={() => cast("reject")}>
          {busy === "reject" ? "Saving…" : "Don't build it"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-air">{error}</p>}
    </article>
  );
}

function DecidedRow({ proposal: p, room }: { proposal: Proposal; room: RoomState }) {
  const ok = p.status === "approved";
  return (
    <li className="flex items-center gap-2 py-1 text-sm text-muted">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-label={ok ? "Built" : "Not built"} role="img"
        fill="none" stroke={ok ? "var(--color-ink)" : "var(--color-air)"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {ok ? <path d="M3 8.5l3.2 3L13 4.5" /> : <path d="M4 4l8 8M12 4l-8 8" />}
      </svg>
      <span className="truncate"><span className="text-ink">{p.title}</span> · {agentName(room, p.agentId)}</span>
    </li>
  );
}
