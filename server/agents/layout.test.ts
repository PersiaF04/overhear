import { test } from "node:test";
import assert from "node:assert/strict";
import type { SkeletonElement } from "../../src/shared/contract.ts";
import { bbox, chooseOrigin, placeElements } from "./layout.ts";
import { claudeArgs, parseEnvelope, parseStreamLine } from "./runClaude.ts";

const overlaps = (a: SkeletonElement[], b: SkeletonElement[]) => a.some((x) => b.some((y) => {
  const p = bbox(x); const q = bbox(y);
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
}));

const drawing = (): SkeletonElement[] => [
  { type: "rectangle", id: "a", x: 40, y: 30, width: 300, height: 200, label: { text: "App" } },
  { type: "rectangle", id: "b", x: 500, y: 300, width: 300, height: 200 },
  { type: "arrow", x: 340, y: 130, points: [[0, 0], [160, 200]], start: { id: "a" }, end: { id: "zzz" } },
  { type: "text", x: 40, y: 560, text: "footer" },
];

test("empty canvas places at 0,0", () => assert.deepEqual(chooseOrigin([]), { x: 0, y: 0 }));

test("a new drawing never overlaps what is already there", () => {
  let canvas: SkeletonElement[] = [];
  for (let i = 0; i < 3; i++) {
    const placed = placeElements(drawing(), chooseOrigin(canvas), `p${i}`);
    assert.equal(overlaps(placed, canvas), false);
    canvas = canvas.concat(placed);
  }
  assert.equal(chooseOrigin(canvas).x, 3000);
});

test("ids are prefixed and arrow bindings follow; unknown bindings dropped", () => {
  const out = placeElements(drawing(), { x: 1000, y: 0 }, "prop1");
  assert.deepEqual(out.map((e) => e.id), ["prop1-0", "prop1-1", "prop1-2", "prop1-3"]);
  assert.deepEqual(out[2].start, { id: "prop1-0" });
  assert.equal(out[2].end, undefined);
  assert.equal(out[0].x, 1000);
  assert.equal(out[0].y, 0);
});

test("runClaude args and envelope", () => {
  const args = claudeArgs("SYS");
  assert.equal(args.at(-1), "SYS");
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(parseEnvelope('{"type":"result","is_error":false,"result":"{}"}'), "{}");
  assert.throws(() => parseEnvelope('{"is_error":true,"result":"boom"}'));
});

test("parseStreamLine reads text deltas, the result and errors", () => {
  assert.deepEqual(parseStreamLine('{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}'), { delta: "Hi" });
  assert.deepEqual(parseStreamLine('{"type":"result","is_error":false,"result":"all"}'), { result: "all" });
  assert.deepEqual(parseStreamLine('{"type":"result","is_error":true,"result":"bad"}'), { error: "bad" });
  assert.deepEqual(parseStreamLine("not json"), {});
  assert.ok(claudeArgs("S", true).includes("--include-partial-messages"));
});
