// Spoken mode: the helper says short lines out loud when the room changes.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Participant, RoomState } from "../../shared/contract.ts";
import { hush, say, setVoiceTarget } from "./speaker.ts";

const KEY = "overhear:voice";

/** Lines to speak for the change from `before` to `after`. */
export function spokenLines(before: RoomState, after: RoomState): string[] {
  const lines: string[] = [];
  const agentName = (id: string) => after.agents.find((a) => a.id === id)?.name ?? "The helper";
  const was = new Map(before.proposals.map((p) => [p.id, p.status]));
  for (const p of after.proposals) {
    if (p.status === "pending" && was.get(p.id) !== "pending")
      lines.push(`${agentName(p.agentId)} has a ${p.kind} ready: ${p.title}. Approve it on screen.`);
    if (p.status === "approved" && was.get(p.id) !== "approved") lines.push(`Approved. ${p.title} is on the canvas.`);
  }
  const known = new Set(before.notes.map((n) => n.id));
  for (const n of after.notes) if (n.kind === "flag" && !known.has(n.id)) lines.push(`Heads up. ${n.text}`);
  const state = new Map(before.agents.map((a) => [a.id, a.state]));
  for (const a of after.agents)
    if (a.state === "interrupted" && state.get(a.id) !== "interrupted") lines.push(`Got it, ${a.name} is changing course.`);
  if (after.build?.status !== before.build?.status) {
    if (after.build?.status === "live") lines.push("Your app is live. Scan the code to try it.");
    if (after.build?.status === "failed") lines.push("The build failed.");
  }
  return lines;
}

export function useSpokenMode(room: RoomState, me: Participant | null) {
  const [stored, setStored] = useState<boolean | null>(() => {
    const v = localStorage.getItem(KEY);
    return v === null ? null : v === "on";
  });
  // Default on only for the host, so one laptop in the room speaks.
  const on = stored ?? (!!me && room.hostId === me.id);
  const prev = useRef<RoomState | null>(null);
  useEffect(() => setVoiceTarget(room.id, me?.id), [room.id, me?.id]);

  useEffect(() => {
    const before = prev.current;
    prev.current = room;
    if (before && on) spokenLines(before, room).forEach(say);
  }, [room, on]);

  useEffect(() => { if (!on) hush(); }, [on]);
  useEffect(() => hush, []);

  const toggle = useCallback(() => {
    localStorage.setItem(KEY, on ? "off" : "on");
    setStored(!on);
  }, [on]);
  return { on, toggle };
}
