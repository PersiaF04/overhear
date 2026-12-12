// Room server entry point. Routes live in server/routes.ts once the room lane lands.
import { createServer } from "node:http";
import { health } from "./health.ts";

const port = Number(process.env.PORT ?? 8787);

export const server = createServer((req, res) => {
  if (req.url === "/api/health") return health(req, res);
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

if (import.meta.main) server.listen(port, () => console.log(`overhear server on :${port}`));
