import { test } from "node:test";
import assert from "node:assert/strict";
import { reportErrors, type ErrorReport } from "./reportErrors.ts";

test("reports error messages and script paths only, deduped and capped", () => {
  const handlers = new Map<string, (e: unknown) => void>();
  const sent: ErrorReport[] = [];
  reportErrors({ addEventListener: (t: string, h: (e: unknown) => void) => handlers.set(t, h) } as never, (r) => sent.push(r), 2);
  const error = handlers.get("error")!; const rejection = handlers.get("unhandledrejection")!;
  error({ message: "boom", filename: "http://localhost/assets/index.js?token=abc", lineno: 3, colno: 9 });
  error({ message: "boom", filename: "http://localhost/assets/index.js", lineno: 3, colno: 9 }); // same again: dropped
  rejection({ reason: { text: "what someone said" } });
  rejection({ reason: new TypeError("third") }); // over the cap of 2
  assert.deepEqual(sent, [
    { kind: "error", message: "boom", file: "/assets/index.js", line: 3, col: 9 },
    { kind: "rejection", message: "non-error rejection" },
  ]);
});
