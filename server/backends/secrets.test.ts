import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createSecretRoutes, type ProxyFetch } from "./secrets.ts";

const KEY = "sk-SECRET-123";
const keys: Record<string, { value: string; host: string; header: string }> = {
  OPENAI_API_KEY: { value: KEY, host: "api.openai.com", header: "bearer" },
  WEATHER_KEY: { value: KEY, host: "api.weather.com", header: "x-api-key" },
};

async function setup(reply: () => Response = () => new Response('{"ok":1}', { headers: { "content-type": "application/json" } })) {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetcher: ProxyFetch = async (url, init) => { sent.push({ url, init }); return reply(); };
  const handle = createSecretRoutes({ appKey: (room, name) => (room === "R" ? keys[name] : undefined) }, fetcher);
  const srv = createServer((req, res) => void handle(req, res));
  await new Promise<void>((ok) => srv.listen(0, ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/apps`;
  const call = async (body: unknown, path = "R/secret/OPENAI_API_KEY") => {
    const r = await fetch(`${base}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    assert.ok(!text.includes(KEY), `key leaked: ${text}`);
    return { status: r.status, data: JSON.parse(text) };
  };
  return { sent, call, close: () => new Promise<void>((ok) => srv.close(() => ok())) };
}

test("proxies to the key's own host with the key added and caller auth dropped", async () => {
  const s = await setup();
  try {
    const r = await s.call({ url: "https://api.openai.com/v1/models", method: "post", body: "{}",
      headers: { Authorization: "Bearer mine", Cookie: "a=b", Host: "evil.com", "X-Trace": "1" } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { status: 200, headers: { "content-type": "application/json" }, body: '{"ok":1}' });
    assert.equal(s.sent[0].url, "https://api.openai.com/v1/models");
    assert.deepEqual(s.sent[0].init.headers, { "x-trace": "1", authorization: `Bearer ${KEY}` });
    assert.equal(s.sent[0].init.method, "POST");
    assert.equal(s.sent[0].init.redirect, "manual");
    await s.call({ url: "https://api.weather.com/now", headers: { "X-Api-Key": "spoof" } }, "R/secret/WEATHER_KEY");
    assert.deepEqual(s.sent[1].init.headers, { "x-api-key": KEY });
  } finally { await s.close(); }
});

test("refuses other hosts, http, subdomains, userinfo, ports and unknown keys", async () => {
  const s = await setup();
  try {
    assert.equal((await s.call({ url: "http://api.openai.com/v1" })).status, 400);
    for (const url of ["https://evil.com/", "https://evil.api.openai.com/", "https://api.openai.com.evil.com/",
      "https://api.openai.com@evil.com/", "https://user:pw@api.openai.com/", "https://api.openai.com:8443/", "https://api.openai.com./"]) {
      assert.equal((await s.call({ url })).status, 403, url);
    }
    assert.equal((await s.call({ url: "https://api.openai.com/", method: "TRACE" })).status, 400);
    assert.equal((await s.call({ url: "https://api.openai.com/", headers: { "x-a": "1\r\nx-b: 2" } })).status, 400);
    assert.equal((await s.call({ url: "https://api.openai.com/" }, "R/secret/NOPE")).status, 404);
    assert.equal((await s.call({ url: "https://api.openai.com/" }, "OTHER/secret/OPENAI_API_KEY")).status, 404);
    assert.equal((await s.call({ url: "https://api.openai.com/", method: "POST", body: "x".repeat(100_001) })).status, 413);
    assert.equal(s.sent.length, 0);
  } finally { await s.close(); }
});

test("never follows redirects, hides an echoed key, caps the reply and reports failures plainly", async () => {
  let next = () => new Response(null, { status: 302, headers: { location: "https://evil.com/" } });
  const s = await setup(() => next());
  try {
    const r = await s.call({ url: "https://api.openai.com/" });
    assert.equal(r.data.status, 302);
    assert.equal(s.sent.length, 1);
    next = () => new Response(`you sent ${KEY}`);
    assert.equal((await s.call({ url: "https://api.openai.com/" })).data.body, "you sent [hidden]");
    next = () => new Response("x".repeat(1_000_001));
    assert.equal((await s.call({ url: "https://api.openai.com/" })).status, 502);
    next = () => { throw new Error(`boom ${KEY}`); };
    const e = await s.call({ url: "https://api.openai.com/" });
    assert.equal(e.status, 502);
    assert.match(e.data.error, /Couldn't reach api\.openai\.com/);
  } finally { await s.close(); }
});

test("rate limit: 60 calls a minute per room, then 429", async () => {
  const s = await setup();
  try {
    for (let i = 0; i < 60; i++) assert.equal((await s.call({ url: "https://api.openai.com/" })).status, 200);
    const r = await s.call({ url: "https://api.openai.com/" });
    assert.equal(r.status, 429);
    assert.match(r.data.error, /Too many calls/);
  } finally { await s.close(); }
});
