import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStatic } from "./static.ts";

function call(serve: ReturnType<typeof createStatic>, url: string) {
  return new Promise<{ ok: boolean; type?: string; body: string }>((done) => {
    let type: string | undefined; let body = "";
    const res = { writeHead: (_s: number, h: Record<string, string>) => { type = h["content-type"]; },
      write: (c: Buffer) => { body += c; return true; }, end: (c?: Buffer) => { if (c) body += c; done({ ok: true, type, body }); },
      on: () => res, once: () => res, emit: () => true, removeListener: () => res };
    const ok = serve({ url } as never, res as never);
    if (!ok) done({ ok, body });
  });
}

test("serves files, falls back to index.html, blocks traversal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ovh-"));
  writeFileSync(join(dir, "index.html"), "INDEX"); writeFileSync(join(dir, "a.js"), "JS");
  const serve = createStatic(dir);
  assert.equal((await call(serve, "/a.js")).body, "JS");
  assert.equal((await call(serve, "/r/ABCDE")).body, "INDEX");
  assert.equal((await call(serve, "/../../etc/passwd")).body, "INDEX");
  assert.equal((await call(serve, "/%E0%A4%A")).body, "INDEX");
  assert.equal((await call(createStatic(join(dir, "none")), "/")).ok, false);
});
