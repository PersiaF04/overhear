// #212: who a spoken line is for. "Engineer, …" goes to the builder and never to the drawing agents;
// "Helper, …" and everything else go to the agents as before (docs/build-steering.md).
// #213: "Engineer, build it" proposes a build card instead of building; approving it starts the build.
import { AGENT_NAMES, addressedTo, type AgentState, type AgentStatus, type Proposal, type RoomState } from "../../src/shared/contract.ts";
import type { Coordinator, NewProposal } from "../ports.ts";
import { voiceChange } from "./steer.ts";

/** "build it", "deploy it", "ship it now please": a whole build, not a change to the app. */
export const BUILD_ASK = /^(?:please\s+)?(?:build|deploy|ship|launch|publish)(?:\s+(?:it|this|that|the app))?(?:\s+(?:now|please))*[.!]*$/i;

export interface VoiceDeps {
  rooms: {
    get(roomId: string): RoomState | undefined;
    addProposal(roomId: string, p: NewProposal): Proposal;
    setAgent(roomId: string, status: AgentStatus): void;
  };
  steer: { change(roomId: string, participantId: string, text: string): unknown };
  /** Starts the same build as "Build it"; throws a plain-words error when the room can't build. */
  build: (roomId: string, card: Proposal) => Promise<void>;
  /** Why this room can't build now (capped), in plain words; undefined when it can. */
  refusal: (roomId: string) => string | undefined;
  now?: () => number;
}

const ENGINEER = AGENT_NAMES.find((a) => a.role === "engineer")!;
const running = (r: RoomState) => r.build.status === "building" || r.build.status === "deploying";

export function createEngineer({ rooms, steer, build, refusal, now = Date.now }: VoiceDeps) {
  const status = (roomId: string, state: AgentState, task?: string) =>
    rooms.setAgent(roomId, { id: "engineer", name: ENGINEER.name, role: ENGINEER.does, state, task, updatedAt: now() });

  function propose(roomId: string, by: string, lineId: string): void {
    const why = running(rooms.get(roomId)!) ? "a build is already running" : refusal(roomId);
    if (why) return status(roomId, "idle", `Can't build: ${why}`);
    rooms.addProposal(roomId, { agentId: "engineer", kind: "build", title: "Build the app", elements: [], notes: [], basedOn: [lineId],
      summary: `${by} asked the Engineer to build the app from the approved designs and notes.` });
    status(roomId, "waiting", "Waiting for approval: Build the app");
  }

  return {
    route: (inner: Coordinator): Coordinator => ({
      nudge: (roomId) => inner.nudge(roomId),
      onUtterance(roomId, u) {
        if (addressedTo(u.text)?.role !== "engineer") return inner.onUtterance(roomId, u);
        const text = voiceChange(u.text); const room = rooms.get(roomId);
        if (!text || u.ignored || !room || !room.participants.some((p) => p.id === u.speakerId)) return;
        if (BUILD_ASK.test(text)) return propose(roomId, u.speakerName, u.id);
        if (room.build.status === "idle") return;
        // A claimed shared-mic voice steers as that voice, not as its claimer: a mic can't prove who spoke (#104).
        try { steer.change(roomId, u.voiceId ?? u.speakerId, text); } catch { /* not steerable now (capped, saving) */ }
      },
    }),
    /** Called once a proposal is approved (room.ts): a build card starts the build, or says why it can't. */
    onApproved(roomId: string, p: Proposal): void {
      const room = rooms.get(roomId);
      if (p.kind !== "build" || !room) return;
      if (running(room)) return status(roomId, "idle", "Can't build: a build is already running");
      try {
        build(roomId, p).catch((e) => console.error("build failed:", e));
        status(roomId, "idle", "Building the app");
      } catch (e) { status(roomId, "idle", `Can't build: ${(e as Error).message}`); }
    },
  };
}
