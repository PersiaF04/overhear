import { test } from "node:test";
import assert from "node:assert/strict";
import type { SkeletonElement } from "../../src/shared/contract.ts";
import { bbox } from "./layout.ts";
import { AREA, type Graph, graphFromElements, layoutGraph } from "./graphLayout.ts";

const node = (id: string, label = `Service ${id}`, shape?: "box" | "db" | "actor" | "decision") => ({ id, label, ...(shape ? { shape } : {}) });

/** No two shapes overlap, every arrow is bound at both ends to a shape, and everything sits inside the area at the origin. */
function check(els: SkeletonElement[]) {
  const shapes = els.filter((e) => e.type !== "arrow");
  const ids = new Set(shapes.map((e) => e.id));
  for (const e of els) {
    const b = bbox(e);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= AREA.w && b.y + b.h <= AREA.h, `${e.id} outside the area`);
    if (e.type === "arrow") assert.ok(ids.has(e.start?.id) && ids.has(e.end?.id), `${e.id} unbound`);
  }
  for (const [i, a] of shapes.entries()) for (const b of shapes.slice(i + 1)) {
    const p = bbox(a); const q = bbox(b);
    assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${a.id} overlaps ${b.id}`);
  }
}

test("a chain runs left to right, a long one wraps into rows", () => {
  const els = layoutGraph({ nodes: ["a", "b", "c"].map((id) => node(id)), edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] });
  check(els);
  const xs = els.filter((e) => e.type === "rectangle").map((e) => e.x);
  assert.deepEqual(xs, [...xs].sort((p, q) => p - q));
  const ids = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const long = layoutGraph({ nodes: ids.map((id) => node(id)), edges: ids.slice(1).map((id, i) => ({ from: ids[i], to: id })) });
  check(long);
  assert.ok(new Set(long.filter((e) => e.type === "rectangle").map((e) => e.y)).size > 1, "wrapped");
});

test("a branch, shapes and edge labels", () => {
  const g: Graph = { nodes: [node("u", "User", "actor"), node("ok", "Valid?", "decision"), node("db", "Postgres", "db"), node("err", "Error page")],
    edges: [{ from: "u", to: "ok" }, { from: "ok", to: "db", label: "yes" }, { from: "ok", to: "err", label: "no" }, { from: "ok", to: "ghost" }] };
  const els = layoutGraph(g);
  check(els);
  assert.deepEqual(els.map((e) => e.type), ["ellipse", "diamond", "ellipse", "rectangle", "arrow", "arrow", "arrow"], "edge to an unknown node dropped");
  assert.deepEqual(els.filter((e) => e.type === "arrow").map((e) => e.label?.text), [undefined, "yes", "no"]);
  const arrow = els.find((e) => e.label?.text === "yes")!;
  assert.deepEqual((arrow.points as number[][])[0], [0, 0], "points are relative to the arrow");
});

test("a cycle, and a graph too big for the area is capped and fitted", () => {
  check(layoutGraph({ nodes: ["a", "b", "c"].map((id) => node(id)), edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "a", to: "a" }] }));
  const ids = Array.from({ length: 30 }, (_, i) => `n${i}`);
  const big = layoutGraph({ nodes: ids.map((id) => node(id, "A rather long service name here")), edges: ids.slice(1).map((id) => ({ from: "n0", to: id })) });
  check(big);
  assert.equal(big.filter((e) => e.type === "rectangle").length, 12);
});

test("#93: a drawing goes back to the same graph", () => {
  const g: Graph = { nodes: [node("n1", "Web", "actor"), node("n2", "API"), node("n3", "Store", "db")], edges: [{ from: "n1", to: "n2", label: "HTTPS" }, { from: "n2", to: "n3" }] };
  assert.deepEqual(graphFromElements(layoutGraph(g)), { ...g, nodes: g.nodes.map((n) => ({ shape: "box", ...n })) });
  const plain: SkeletonElement[] = [{ type: "ellipse", id: "x", x: 0, y: 0, label: { text: "Queue" } }, { type: "text", id: "t", x: 0, y: 0, text: "note" },
    { type: "arrow", id: "a", x: 0, y: 0, start: { id: "x" }, end: { id: "t" } }];
  assert.deepEqual(graphFromElements(plain), { nodes: [{ id: "n1", label: "Queue", shape: "db" }], edges: [] });
});
