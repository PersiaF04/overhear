// "That's me" (#104, docs/shared-mic.md): a person claims a voice voice/shared_mic.py heard, and its lines become theirs.
import type { Participant, RoomState, Utterance } from "../src/shared/contract.ts";
import { RoomError } from "./room.ts";

const isSpeaker = (p: Participant) => p.kind === "shared-mic-speaker";

/** Who a line from `speaker` belongs to: the person who claimed it, else the speaker itself. */
export function owner(room: RoomState, speaker: Participant | undefined): Participant | undefined {
  const by = speaker?.claimedBy && room.participants.find((p) => p.id === speaker.claimedBy);
  return by || speaker;
}

/** Moves a line to `to`; voiceId remembers the shared-mic speaker it came from, so an unclaim can give it back. */
function move(u: Utterance, to: Participant, voiceId: string | undefined): void {
  Object.assign(u, { speakerId: to.id, speakerName: to.name, ignored: to.muted });
  if (voiceId) u.voiceId = voiceId;
  else delete u.voiceId;
}

/** Applies a claim (or, with remove, an unclaim) to the room. Returns the speaker. */
export function claim(room: RoomState, who: Participant, speaker: Participant, remove: boolean): Participant {
  if (!isSpeaker(speaker)) throw new RoomError(400, "only a shared-mic speaker can be claimed");
  if (remove) {
    if (!speaker.claimedBy) return speaker;
    if (who.id !== speaker.claimedBy && who.id !== room.hostId) throw new RoomError(403, "only whoever claimed it or the host can undo that");
    delete speaker.claimedBy;
    for (const u of room.transcript) if (u.voiceId === speaker.id) move(u, speaker, undefined);
    return speaker;
  }
  if (isSpeaker(who)) throw new RoomError(400, "a shared-mic speaker can't claim another");
  if (speaker.claimedBy && speaker.claimedBy !== who.id) throw new RoomError(409, "someone else has claimed this voice");
  speaker.claimedBy = who.id;
  for (const u of room.transcript) if (u.speakerId === speaker.id) move(u, who, speaker.id);
  return speaker;
}
