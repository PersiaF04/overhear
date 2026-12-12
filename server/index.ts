// Room server entry point: rooms + routes, the live agent coordinator, and the offline replay.
import { createServer } from "node:http";
import { health } from "./health.ts";
import { createRooms, RoomError } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";
import { createCoordinator } from "./agents/coordinator.ts";
import { runClaude } from "./agents/runClaude.ts";
import { createReplay } from "./replay/player.ts";
import { gateCoordinator, limitConcurrency } from "./wiring.ts";
import { createStatic } from "./static.ts";

const port = Number(process.env.PORT ?? 8787);

export const rooms = createRooms();
const replay = createReplay(rooms);
// Live agents stay quiet in a room while its recorded demo plays. OVERHEAR_AGENTS=off disables them.
if (process.env.OVERHEAR_AGENTS !== "off") {
  rooms.setCoordinator(gateCoordinator(createCoordinator(rooms, limitConcurrency(runClaude, Number(process.env.OVERHEAR_MAX_CLAUDE ?? 1))), replay.isReplaying));
}
export const deps: RouteDeps = {
  rooms,
  replay: (roomId, script) => {
    if (!rooms.get(roomId)) throw new RoomError(404, "room not found");
    try { replay(roomId, script); } catch { throw new RoomError(400, "unknown script"); }
  },
};
const routes = createRoutes(deps);
const serveUi = createStatic();

export const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  if (!req.url?.startsWith("/api/") && req.method === "GET" && serveUi(req, res)) return;
  void routes(req, res);
});

// A demo must not die on one bad request or agent turn: log it and keep serving.
process.on("uncaughtException", (e) => console.error("uncaught:", e));
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));

if (import.meta.main) server.listen(port, () => console.log(`overhear server on :${port}`));
