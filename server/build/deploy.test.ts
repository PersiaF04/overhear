import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeploy } from "./deploy.ts";

test("deploy fallback: stores html and returns /apps/:roomId/", async () => {
  const apps = new Map<string, string>();
  const deploy = createDeploy({ PUBLIC_URL: "https://h" }, { apps });
  assert.equal(await deploy("AB12C", "<html></html>"), "https://h/apps/AB12C/");
  assert.equal(apps.get("AB12C"), "<html></html>");
  assert.equal(await createDeploy({})("Z", "x"), "/apps/Z/");
});

test("deploy vercel: request shape, polls until READY, returns alias", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const replies = [{ id: "dpl_1", readyState: "QUEUED", url: "a.vercel.app" }, { id: "dpl_1", readyState: "BUILDING" },
    { id: "dpl_1", readyState: "READY", url: "a.vercel.app", alias: ["overhear-ab.vercel.app"] }];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(replies.shift()), { status: 200 });
  }) as unknown as typeof fetch;
  const deploy = createDeploy({ VERCEL_TOKEN: "tok", VERCEL_TEAM_ID: "team_1" }, { fetch: fakeFetch, sleep: async () => {} });
  assert.equal(await deploy("AB", "<html></html>"), "https://overhear-ab.vercel.app");
  assert.equal(calls[0].url, "https://api.vercel.com/v13/deployments?teamId=team_1");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal((calls[0].init!.headers as Record<string, string>).authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    name: "overhear-ab", files: [{ file: "index.html", data: "<html></html>" }], projectSettings: { framework: null }, target: "production",
  });
  assert.equal(calls[1].url, "https://api.vercel.com/v13/deployments/dpl_1?teamId=team_1");
  assert.equal(calls.length, 3);
});

test("deploy vercel: ERROR state throws", async () => {
  const fakeFetch = (async () => new Response(JSON.stringify({ id: "d", readyState: "ERROR" }))) as unknown as typeof fetch;
  await assert.rejects(createDeploy({ VERCEL_TOKEN: "t" }, { fetch: fakeFetch })("A", "x"), /ERROR/);
});
