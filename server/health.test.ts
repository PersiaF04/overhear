import { test } from "node:test";
import assert from "node:assert/strict";
import { health } from "./health.ts";

test("health returns ok", () => {
  let status = 0; let body = "";
  const res = { writeHead: (s: number) => { status = s; }, end: (b: string) => { body = b; } };
  health({} as never, res as never);
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), { ok: true });
});
