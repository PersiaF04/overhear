// Who a transcript line is shown as. A browser mic hears everyone near the laptop, so in a lean room (no speaker
// separation) its lines read "Ana's session", not "Ana", which would be wrong whenever someone else at the laptop speaks.
import type { Participant, RoomState } from "../../shared/contract.ts";

export function speakerLabel(room: Pick<RoomState, "engine" | "participants">, speakerId: string, name: string): string {
  if (room.engine !== "lean") return name;
  const who: Pick<Participant, "kind"> | undefined = room.participants.find((p) => p.id === speakerId);
  // Shared-mic voices ("Speaker 2") are already one voice each; the replay voice has no participant.
  if (!who || who.kind === "shared-mic-speaker") return name;
  return `${name}'s session`;
}
