import { test } from "node:test";
import assert from "node:assert/strict";
import type { SkeletonElement } from "../../src/shared/contract.ts";
import { bbox } from "./layout.ts";
import { AREA } from "./graphLayout.ts";
import { type Component, COMPONENT_TYPES, type Screen, screenFromElements, wireframe } from "./wireframe.ts";

/** Everything inside the frame, the frame inside the area at the origin, and no two other elements overlapping. */
function check(els: SkeletonElement[]) {
  const [frame, ...rest] = els; const f = bbox(frame);
  assert.ok(f.x === 0 && f.y === 0 && f.w <= AREA.w && f.h <= AREA.h, "frame outside the area");
  for (const e of rest) { const b = bbox(e); assert.ok(b.x >= f.x && b.y >= f.y && b.x + b.w <= f.w && b.y + b.h <= f.h, `${e.id} outside the frame`); }
  for (const [i, a] of rest.entries()) for (const b of rest.slice(i + 1)) {
    const p = bbox(a); const q = bbox(b);
    assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${a.id} overlaps ${b.id}`);
  }
}
const draw = (c: Component, device: Screen["device"] = "mobile") => { const els = wireframe({ device, components: [c] }); check(els); return els.slice(1); };
const texts = (els: SkeletonElement[]) => els.map((e) => e.label?.text);

test("every component type draws inside the frame and keeps its spec on its first element", () => {
  for (const type of COMPONENT_TYPES) for (const device of ["mobile", "desktop"] as const) {
    const els = draw({ type, label: "Label" }, device);
    assert.ok(els.length > 0, type);
    assert.deepEqual(els[0].customData, { component: { type, label: "Label" } });
  }
});

test("each type's shape: rows, cells, boxes and bars", () => {
  assert.deepEqual(texts(draw({ type: "nav", label: "Acme", items: ["Docs", "Pricing"] }, "desktop")), ["Acme", "Docs", "Pricing"]);
  const tabs = draw({ type: "tabs", items: ["All", "Unread"] });
  assert.deepEqual(texts(tabs), ["All", "Unread"]);
  assert.equal(tabs[0].y, tabs[1].y, "tabs sit side by side");
  assert.ok(tabs[0].backgroundColor && !tabs[1].backgroundColor, "the first tab is selected");
  assert.deepEqual(["header", "search", "input", "image"].map((type) => texts(draw({ type } as Component))), [["Header"], ["Search"], ["Input"], ["Image"]], "defaults");
  const [mobile] = draw({ type: "button", label: "Sign in" }); const [desktop] = draw({ type: "button", label: "Sign in" }, "desktop");
  assert.ok(mobile.width! > 300 && desktop.width === 240, "full width on mobile, fixed on desktop");
  const list = draw({ type: "list", label: "Recent", items: ["A", "B", "C", "D", "E", "F", "G"] });
  assert.deepEqual(texts(list), ["Recent", "A", "B", "C", "D", "E", "F"], "a heading, then one row per item (at most 6)");
  assert.equal(new Set(list.map((e) => e.x)).size, 1, "rows stack");
  assert.deepEqual(texts(draw({ type: "card", label: "Plan", items: ["Pro", "$9"] })), ["Plan\nPro\n$9"]);
  assert.equal(draw({ type: "text", label: "Welcome back" })[0].strokeColor, "transparent");
  const chart = draw({ type: "chart", label: "Sales", items: ["Q1", "Q2", "Q3"] });
  assert.deepEqual(chart.map((e) => e.type), ["rectangle", "rectangle", "rectangle", "rectangle", "line"], "a heading, a bar per item and an axis");
  const nav = draw({ type: "bottomNav", items: ["Home", "Me"] });
  assert.equal(nav.length, 2);
  assert.equal(nav[0].y + nav[0].height!, Math.round(651 * 600 / 667), "pinned to the bottom of the frame");
});

test("a whole screen fits the area with nothing overlapping; what passes the bottom is dropped", () => {
  const screen: Screen = { device: "mobile", components: [{ type: "header", label: "Shop" }, { type: "search" }, { type: "tabs", items: ["New", "Sale"] },
    { type: "image", label: "Hero" }, { type: "list", items: ["Shoes", "Bags", "Hats", "Socks"] }, { type: "bottomNav", items: ["Home", "Cart", "Me"] }, { type: "card", label: "Offer" }] };
  const els = wireframe(screen);
  check(els);
  const kept = screenFromElements(els).components.map((c) => c.type);
  assert.deepEqual(kept, ["header", "search", "tabs", "image", "list", "bottomNav"], "the card after the list no longer fits");
  const many = wireframe({ device: "desktop", components: Array.from({ length: 30 }, (_, i) => ({ type: "button", label: `B${i}` })) });
  check(many);
  assert.ok(screenFromElements(many).components.length <= 12);
  check(wireframe({ device: "watch" as "mobile", components: [{ type: "slider" as "text" }, { type: "toString" as "text" }, { type: "text", label: "x ".repeat(200) }] }));
});

test("#93: a drawing goes back to its component tree", () => {
  const screen: Screen = { device: "desktop", components: [{ type: "nav", label: "Acme", items: ["Docs"] }, { type: "chart", label: "Revenue", items: ["Jan", "Feb"] }, { type: "button", label: "Export" }] };
  assert.deepEqual(screenFromElements(wireframe(screen)), screen);
  const plain: SkeletonElement[] = [{ type: "text", x: 0, y: 90, text: "Footer" }, { type: "rectangle", x: 0, y: 10, width: 9, height: 9, label: { text: "Login" } }, { type: "line", x: 0, y: 0 }];
  assert.deepEqual(screenFromElements(plain), { device: "mobile", components: [{ type: "text", label: "Login" }, { type: "text", label: "Footer" }] });
});
