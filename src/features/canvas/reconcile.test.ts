import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileScene } from "./reconcile.ts";

const ids = (els: readonly { id: string }[]) => els.map((e) => e.id);
const el = (id: string) => ({ id });
const label = (id: string, shape: string) => ({ id, containerId: shape });

test("equal-count replacement swaps ids instead of skipping", () => {
  const scene = [el("a"), el("b"), el("c")];
  const { elements, added } = reconcileScene(scene, new Set(["a", "b", "c"]), [el("x"), el("y"), el("z")]);
  assert.deepEqual(ids(elements), ["x", "y", "z"]);
  assert.deepEqual(ids(added), ["x", "y", "z"]);
});

test("growth appends the new ids and still replaces changed ones", () => {
  const scene = [el("a"), el("b")];
  const { elements, added } = reconcileScene(scene, new Set(["a", "b"]), [el("a"), el("x"), el("y")]);
  assert.deepEqual(ids(elements), ["a", "x", "y"]);
  assert.deepEqual(ids(added), ["x", "y"]);
});

test("shrink removes absent ids but keeps local-only elements", () => {
  const scene = [el("a"), el("b"), el("mine")];
  const { elements, added } = reconcileScene(scene, new Set(["a", "b"]), [el("a")]);
  assert.deepEqual(ids(elements), ["a", "mine"]);
  assert.deepEqual(ids(added), []);
});

test("local edits to a surviving approved element are kept", () => {
  const scene: { id: string; x?: number }[] = [{ id: "a", x: 999 }, el("b")];
  const next = [el("a"), el("b")]; // same ids: unchanged content server-side
  const { elements } = reconcileScene<{ id: string; x?: number }>(scene, new Set(["a", "b"]), next);
  assert.equal(elements[0].x, 999); // the scene version, not the snapshot copy
});

test("new elements land under local annotations drawn on top", () => {
  const scene = [el("a"), el("mine")]; // "mine" was drawn above approved "a"
  const { elements } = reconcileScene(scene, new Set(["a"]), [el("a"), el("x")]);
  assert.deepEqual(ids(elements), ["a", "x", "mine"]);
});

test("a revision lands where its drawing was, above what was under it", () => {
  const scene = [el("bg"), el("a"), el("b")]; // "bg" is a local background
  const { elements } = reconcileScene(scene, new Set(["a", "b"]), [el("x"), el("y")]);
  assert.deepEqual(ids(elements), ["bg", "x", "y"]);
});

test("labels follow their shape: kept with it, added only with a new one", () => {
  const scene = [el("a"), label("l1", "a"), el("b")];
  const next = [el("a"), label("l2", "a"), el("x"), label("lx", "x")];
  const { elements, added } = reconcileScene(scene, new Set(["a", "l1", "b"]), next);
  assert.deepEqual(ids(elements), ["a", "l1", "x", "lx"]); // l1 kept, l2 not duplicated, b gone
  assert.deepEqual(ids(added), ["x", "lx"]);
});

test("local elements survive an unchanged or empty snapshot", () => {
  const scene = [el("mine"), el("a")];
  const { elements } = reconcileScene(scene, new Set(["a"]), []);
  assert.deepEqual(ids(elements), ["mine"]);
});
