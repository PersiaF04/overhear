// "That's me" (#104, docs/shared-mic.md): a person claims a voice voice/shared_mic.py heard, and its lines become theirs.
import type { Participant, RoomState, Utterance } from "../src/shared/contract.ts";
import { RoomError } from "./room.ts";

const isSpeaker = (p: Participant) => p.kind === "shared-mic-speaker";
/** The name voice/shared_mic.py gives lines it can't match to one voice (SHARED_NAME there). */
export const SHARED_MIC = "Shared mic";

/** Who a line from `speaker` belongs to: the person who claimed it, else the speaker itself. */
export function owner(room: RoomState, speaker: Participant | undefined): Participant | undefined {
  // #163: a claim counts only while voice matching is on (a room saved before #163 may still hold one).
  const by = room.voiceMatching && speaker?.claimedBy && room.participants.find((p) => p.id === speaker.claimedBy);
  return by || speaker;
}

/** A line is ignored while the person or the voice it came from is muted (muting "Speaker 1" still works once claimed). */
export function silenced(room: RoomState, u: Utterance): boolean {
  return room.participants.some((p) => p.muted && (p.id === u.speakerId || p.id === u.voiceId));
}

/** Moves a line to `to`; voiceId remembers the shared-mic speaker it came from, so an unclaim can give it back. */
function move(room: RoomState, u: Utterance, to: Participant, voiceId: string | undefined): void {
  Object.assign(u, { speakerId: to.id, speakerName: to.name });
  if (voiceId) u.voiceId = voiceId;
  else delete u.voiceId;
  u.ignored = silenced(room, u);
}

/** Applies a claim (or, with remove, an unclaim) to the room. Returns the speaker.
 * #163: a claim needs the host's voice matching on and the claimer's explicit voice consent (docs/privacy.md). */
export function claim(room: RoomState, who: Participant, speaker: Participant, remove: boolean, voiceConsent = false, at = Date.now()): Participant {
  if (!isSpeaker(speaker)) throw new RoomError(400, "only a shared-mic speaker can be claimed");
  // voice/shared_mic.py posts every voice it can't tell apart as "Shared mic": it is many people, so nobody can claim it.
  if (!remove && speaker.name === SHARED_MIC) throw new RoomError(400, "Shared mic is everyone the mic couldn't tell apart, so it can't be claimed.");
  if (remove) {
    if (!speaker.claimedBy) return speaker;
    if (who.id !== speaker.claimedBy && who.id !== room.hostId) throw new RoomError(403, "only whoever claimed it or the host can undo that");
    delete speaker.claimedBy;
    for (const u of room.transcript) if (u.voiceId === speaker.id) move(room, u, speaker, undefined);
    return speaker;
  }
  if (isSpeaker(who)) throw new RoomError(400, "a shared-mic speaker can't claim another");
  if (!room.voiceMatching) throw new RoomError(403, "Voice matching is off. The host can turn it on in the room settings.");
  if (!voiceConsent) throw new RoomError(400, "Saying \"That's me\" links your voice to your name. Agree to voice matching first.");
  if (speaker.claimedBy && speaker.claimedBy !== who.id) throw new RoomError(409, "someone else has claimed this voice");
  who.voiceConsentAt ??= at;
  speaker.claimedBy = who.id;
  for (const u of room.transcript) if (u.speakerId === speaker.id) move(room, u, who, speaker.id);
  return speaker;
}

/** #163: the host turns voice matching on or off. Off undoes every claim, so each voice's lines go back to "Speaker N". */
export function setMatching(room: RoomState, who: Participant, on: boolean): void {
  if (who.id !== room.hostId) throw new RoomError(403, "only the host can change voice matching");
  room.voiceMatching = on;
  if (!on) for (const s of room.participants) if (isSpeaker(s) && s.claimedBy) claim(room, who, s, true);
}
