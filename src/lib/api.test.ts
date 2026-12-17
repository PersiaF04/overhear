import { test } from "node:test";
import assert from "node:assert/strict";
import { API } from "../shared/contract.ts";

test("create token: kept from /?create= and sent only when starting a room (#118)", async () => {
  const store = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.location = { search: "?create=a%2Bb%2Fc%3D", pathname: "/" }; // a base64 token, URL-encoded as docs/hosting.md says
  let replaced = false;
  g.history = { replaceState: () => { replaced = true; } };
  const { authHeaders } = await import("./api.ts");
  assert.equal(authHeaders(API.createRoom)["x-overhear-create-token"], "a+b/c=");
  assert.ok(replaced, "the token leaves the address bar");
  g.location = { search: "", pathname: "/" };
  assert.equal(authHeaders(API.createRoom)["x-overhear-create-token"], "a+b/c=");
  assert.equal(authHeaders(API.join("ABCDE"))["x-overhear-create-token"], undefined);
});

test("recap and export send who is asking with the key, as the server checks both (#119, #121)", async () => {
  const store = new Map<string, string>([["overhear:ROOM1", JSON.stringify({ participantId: "p 1", name: "Ana", key: "k1" })]]);
  const g = globalThis as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.location = { search: "", pathname: "/" };
  const seen: [string, Record<string, string>][] = [];
  g.fetch = async (url: string, init?: { headers?: Record<string, string> }) => { seen.push([url, init?.headers ?? {}]); return new Response("{}", { status: 200 }); };
  const { api } = await import("./api.ts");
  await api.exportData("ROOM1"); await api.recap("ROOM1"); await api.recapMarkdown("ROOM1");
  for (const [url, headers] of seen) {
    assert.match(url, /[?&]participantId=p%201(&|$)/);
    assert.equal(headers["x-overhear-key"], "k1");
  }
  assert.equal(seen.length, 3);
});

test("#236 link: sends the guest key, then keeps the account's key in its place", async () => {
  const store = new Map<string, string>([["overhear:ROOM2", JSON.stringify({ participantId: "p2", name: "Bo", key: "guest" })]]);
  const g = globalThis as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.location = { search: "", pathname: "/" };
  const seen: [string, string | undefined, string][] = [];
  g.fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    seen.push([url, init.headers["x-overhear-key"], init.body]);
    return new Response(JSON.stringify({ participantId: "p2", key: "account" }), { status: 200 });
  };
  const { linkSignedIn, loadIdentity } = await import("./api.ts");
  await linkSignedIn("ROOM2");
  assert.deepEqual(seen, [[API.link("ROOM2"), "guest", JSON.stringify({ participantId: "p2" })]]);
  assert.deepEqual(loadIdentity("ROOM2"), { participantId: "p2", name: "Bo", key: "account" });
  await linkSignedIn("NOPE");
  assert.equal(seen.length, 1, "no saved identity: nothing to link");
});
