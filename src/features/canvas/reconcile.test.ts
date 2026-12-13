import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileScene } from "./reconcile.ts";

const ids = (els: readonly { id: string }[]) => els.map((e) => e.id);
const el = (id: string) => ({ id });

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
  assert.deepEqual(ids(elements), ["mine", "a"]);
  assert.deepEqual(ids(added), []);
});

test("local elements survive an unchanged or empty snapshot", () => {
  const scene = [el("mine"), el("a")];
  const { elements } = reconcileScene(scene, new Set(["a"]), []);
  assert.deepEqual(ids(elements), ["mine"]);
});
