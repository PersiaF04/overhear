import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { checkToken, createVault, type Fetcher } from "./accounts.ts";
import { createRooms } from "./room.ts";
import { createRoutes } from "./routes.ts";
import { json, type Joined } from "./testing.ts";
import type { ConnectedAccount, RoomState } from "../src/shared/contract.ts";

const reply = (status: number, body: unknown): Fetcher => async () => ({ ok: status < 300, status, json: async () => body });

test("checkToken: names the account, or says plainly that the token failed (never echoing it)", async () => {
  assert.equal(await checkToken("vercel", "t", reply(200, { user: { username: "persia3" } })), "persia3");
  assert.equal(await checkToken("github", "t", reply(200, { login: "PersiaF04" })), "PersiaF04");
  assert.equal(await checkToken("anthropic", "t", reply(200, {})), "API key");
  await assert.rejects(checkToken("vercel", "SECRET123", reply(401, {})), (e: Error) => /didn't work.*401/.test(e.message) && !e.message.includes("SECRET123"));
});

test("two rooms keep their own tokens; RoomState shows who, never the value", async () => {
  const rooms = createRooms();
  const vault = createVault({ publish: (r, a) => rooms.setAccounts(r, a), defaults: () => ({ vercel: false, github: true, builder: true }),
    check: async (_k, t) => `who-${t.slice(0, 3)}` });
  const srv = createServer(createRoutes({ rooms, vault })); await new Promise<void>((ok) => srv.listen(0, ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/rooms`;
  const post = (path: string, body: Record<string, unknown>, key?: string) => fetch(base + path,
    { method: "POST", headers: { "content-type": "application/json", "x-overhear-key": key ?? "" }, body: JSON.stringify(body) });
  try {
    const a = (await json<{ roomId: string }>(await post("", {}))).roomId, b = (await json<{ roomId: string }>(await post("", {}))).roomId;
    const ha = await json<Joined>(await post(`/${a}/join`, { name: "Ana" })), hb = await json<Joined>(await post(`/${b}/join`, { name: "Ben" }));
    const guest = await json<Joined>(await post(`/${a}/join`, { name: "Cy" }));
    assert.equal((await post(`/${a}/accounts`, { participantId: guest.id, kind: "vercel", token: "aaa-token" }, guest.key)).status, 403);
    assert.equal((await json<ConnectedAccount>(await post(`/${a}/accounts`, { participantId: ha.id, kind: "vercel", token: "aaa-token" }, ha.key))).who, "who-aaa");
    await post(`/${b}/accounts`, { participantId: hb.id, kind: "vercel", token: "bbb-token" }, hb.key);
    assert.equal(vault.token(a, "vercel"), "aaa-token");
    assert.equal(vault.token(b, "vercel"), "bbb-token");
    assert.equal((await post(`/${a}/appkeys`, { participantId: ha.id, name: "OPENAI_API_KEY", host: "https://api.openai.com/v1", value: "sk-zzz" }, ha.key)).status, 200);
    assert.equal((await post(`/${a}/appkeys`, { participantId: ha.id, name: "bad name", host: "api.openai.com", value: "x" }, ha.key)).status, 400);
    assert.equal((await post(`/${a}/appkeys`, { participantId: ha.id, name: "LOCAL", host: "localhost", value: "x" }, ha.key)).status, 400);
    const long = "OPENAI_API_KEY" + "X".repeat(60);
    assert.equal((await post(`/${a}/appkeys`, { participantId: ha.id, name: long, remove: true }, ha.key)).status, 400);
    assert.equal((await post(`/${a}/appkeys`, { participantId: ha.id, name: "BIG", host: "api.openai.com", value: "v".repeat(2001) }, ha.key)).status, 400);
    assert.equal(vault.appKey(a, "OPENAI_API_KEY")?.value, "sk-zzz");
    const state = JSON.stringify(await json<RoomState>(await fetch(`${base}/${a}`)));
    assert.match(state, /"who":"who-aaa"/);
    assert.match(state, /"host":"api.openai.com"/);
    assert.match(state, /"serverDefaults":\{"vercel":false,"github":true/);
    for (const secret of ["aaa-token", "bbb-token", "sk-zzz"]) assert.ok(!state.includes(secret), `${secret} leaked`);
    assert.equal((await post(`/${a}/accounts`, { participantId: ha.id, kind: "vercel", remove: true }, ha.key)).status, 204);
    assert.equal(vault.token(a, "vercel"), undefined);
    assert.equal(vault.token(b, "vercel"), "bbb-token");
  } finally { srv.close(); }
});
