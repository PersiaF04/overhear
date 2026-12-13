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

test("local elements survive an unchanged or empty snapshot", () => {
  const scene = [el("mine"), el("a")];
  const { elements } = reconcileScene(scene, new Set(["a"]), []);
  assert.deepEqual(ids(elements), ["mine"]);
});
