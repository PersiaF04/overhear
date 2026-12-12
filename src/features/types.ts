import type { Participant, RoomState } from "../shared/contract.ts";

/** Props every room panel takes. `me` is null until this browser has joined. */
export interface PanelProps { room: RoomState; me: Participant | null }
