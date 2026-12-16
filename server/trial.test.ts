import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRooms } from "./room.ts";
import { createRoutes, type RouteDeps } from "./routes.ts";
import { createUsage } from "./usage.ts";
import { listenClock, siteLinks } from "./trial.ts";

async function serve(deps: Partial<RouteDeps>, fn: (url: string) => Promise<void>) {
  const srv = createServer(createRoutes({ rooms: createRooms(), ...deps }));
  await new Promise<void>((ok) => srv.listen(0, ok));
  try { await fn(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`); } finally { srv.close(); }
}
const user = { id: "u1", key: () => "k" };

test("trial: a room started without sign-in is tagged trial; signed in or with the create token, it isn't", async () => {
  const rooms = createRooms();
  let who: typeof user | undefined;
  const tierOf = async (url: string, headers: Record<string, string> = {}) => {
    const { roomId } = await (await fetch(`${url}/api/rooms`, { method: "POST", headers, body: "{}" })).json() as { roomId: string };
    return rooms.get(roomId)!.tier;
  };
  await serve({ rooms, signedIn: () => who }, async (url) => {
    assert.equal(await tierOf(url), "trial");
    who = user;
    assert.equal(await tierOf(url), undefined);
  });
  await serve({ rooms, createToken: "owner" }, async (url) => {
    assert.equal(await tierOf(url, { "x-overhear-create-token": "owner" }), undefined);
  });
});

test("trial: the clock counts listening time only, in every room", () => {
  const rooms = createRooms(); const id = rooms.createRoom("T", "trial").id; const quiet = rooms.createRoom("Q").id;
  const usage = createUsage({ get: rooms.get, setUsage: rooms.setUsage, ownKey: () => false, env: {} });
  let t = 0; const tick = listenClock(rooms, usage, () => t);
  const ana = rooms.join(id, "Ana");
  t += 60_000; tick(); // nobody listening: not counted
  assert.equal(usage.view(id).listenedSeconds, 0);
  rooms.setListening(id, ana.id, true);
  t += 15_000; tick(); t += 15_000; tick();
  rooms.setListening(id, ana.id, false);
  t += 15_000; tick();
  assert.equal(rooms.get(id)!.usage!.listenedSeconds, 30);
  assert.equal(usage.view(quiet).listenedSeconds, 0);
});

test("trial: site links come from env, http(s) only; GET /api/links serves them", async () => {
  assert.deepEqual(siteLinks({}), {});
  assert.deepEqual(siteLinks({ OVERHEAR_SITE_URL: "https://overhear.example/", OVERHEAR_PRICING_URL: "javascript:alert(1)" }), {
    site: "https://overhear.example", terms: "https://overhear.example/terms", privacy: "https://overhear.example/privacy",
    refund: "https://overhear.example/refund", pricing: "https://overhear.example/pricing",
  });
  assert.deepEqual(siteLinks({ OVERHEAR_PRICING_URL: "https://pay.example/plans" }), { pricing: "https://pay.example/plans" });
  const links = siteLinks({ OVERHEAR_SITE_URL: "https://overhear.example" });
  await serve({ links }, async (url) => assert.deepEqual(await (await fetch(`${url}/api/links`)).json(), links));
});
