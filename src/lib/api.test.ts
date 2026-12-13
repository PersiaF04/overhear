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
