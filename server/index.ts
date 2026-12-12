// Room server entry point.
import { createServer } from "node:http";
import { health } from "./health.ts";
import { createRooms } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";

const port = Number(process.env.PORT ?? 8787);

export const rooms = createRooms();
export const deps: RouteDeps = { rooms };
// TODO(lane agents): rooms.setCoordinator(createCoordinator({ rooms, runModel })) once server/agents/ lands.
// TODO(lane replay): deps.replay = (roomId, script) => ... once server/replay/ lands.
const routes = createRoutes(deps);

export const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  void routes(req, res);
});

if (import.meta.main) server.listen(port, () => console.log(`overhear server on :${port}`));
