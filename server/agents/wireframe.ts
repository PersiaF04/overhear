// Lean Sketcher (#229): the model names a screen's components, this stacks them into a lo-fi wireframe. Out come today's skeleton elements.
import type { SkeletonElement } from "../../src/shared/contract.ts";
import { AREA } from "./graphLayout.ts";

export const COMPONENT_TYPES = ["header", "nav", "tabs", "search", "input", "button", "list", "card", "image", "text", "chart", "bottomNav"] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];
export interface Component { type: ComponentType; label?: string; items?: string[] }
export type Device = "mobile" | "desktop";
/** A screen as a component tree, top to bottom: what the lean Sketcher replies and what #230's templates hold. */
export interface Screen { device: Device; components: Component[] }

export const MAX_COMPONENTS = 12;
export const MAX_ITEMS = 6;
const FRAME: Record<Device, { w: number; h: number }> = { mobile: { w: 375, h: 667 }, desktop: { w: 900, h: 600 } };
const PAD = 16; const GAP = 12; const SEP = 4; const ROW = 44; const SHADE = "#e9ecef";

type At = { x: number; y: number; w: number };
type Drawn = { els: SkeletonElement[]; h: number };
const rect = (x: number, y: number, width: number, height: number, text?: string, extra: Partial<SkeletonElement> = {}): SkeletonElement =>
  ({ type: "rectangle", x, y, width, height, ...(text ? { label: { text } } : {}), ...extra });
/** Text in a borderless box (Excalidraw wraps a label to its box), about 8px a character, 24px a line. */
const note = (text: string, a: At): SkeletonElement => rect(a.x, a.y, a.w, Math.ceil((text.length * 8) / a.w) * 24, text, { strokeColor: "transparent" });
const one = (el: SkeletonElement): Drawn => ({ els: [el], h: el.height! });
const items = (c: Component, fallback: string[]) => (c.items?.length ? c.items : fallback).slice(0, MAX_ITEMS);
/** Cells side by side across the width (tabs, nav bars); the first one shaded when it is the selected one. */
function row(texts: string[], a: At, h: number, selected = false): Drawn {
  const w = (a.w - SEP * (texts.length - 1)) / texts.length;
  return { els: texts.map((t, i) => rect(a.x + i * (w + SEP), a.y, w, h, t, selected && i === 0 ? { backgroundColor: SHADE } : {})), h };
}
/** Elements one under another; each starts at y 0 and is moved down below the one before. */
function column(els: SkeletonElement[], a: At): Drawn {
  let y = a.y;
  const out = els.map((e) => { const moved = { ...e, y }; y += e.height! + SEP; return moved; });
  return { els: out, h: y - SEP - a.y };
}

/** One function per component type: draws it at the top-left of a, as wide as a, and says how tall it is. */
const DRAW: Record<ComponentType, (c: Component, a: At) => Drawn> = {
  header: (c, a) => one(rect(a.x, a.y, a.w, 56, c.label ?? "Header", { backgroundColor: SHADE })),
  nav: (c, a) => row([...(c.label ? [c.label] : []), ...items(c, ["Home", "About", "Contact"])].slice(0, MAX_ITEMS), a, 40),
  tabs: (c, a) => row(items(c, ["Tab 1", "Tab 2", "Tab 3"]), a, 40, true),
  search: (c, a) => one(rect(a.x, a.y, a.w, 40, c.label ?? "Search")),
  input: (c, a) => one(rect(a.x, a.y, a.w, ROW, c.label ?? "Input")),
  button: (c, a) => one(rect(a.x, a.y, a.w > 400 ? 240 : a.w, ROW, c.label ?? "Button", { backgroundColor: SHADE })),
  list: (c, a) => column([...(c.label ? [note(c.label, a)] : []), ...items(c, ["Item 1", "Item 2", "Item 3"]).map((t) => rect(a.x, 0, a.w, ROW, t))], a),
  card: (c, a) => { const lines = [c.label ?? "Card", ...(c.items ?? []).slice(0, MAX_ITEMS)]; return one(rect(a.x, a.y, a.w, lines.length * 24 + 24, lines.join("\n"))); },
  image: (c, a) => one(rect(a.x, a.y, a.w, 160, c.label ?? "Image", { backgroundColor: SHADE })),
  text: (c, a) => one(note(c.label ?? "Text", a)),
  chart: (c, a) => {
    const head = c.label ? [note(c.label, a)] : [];
    const top = a.y + (head[0] ? head[0].height! + SEP : 0); const base = top + 120;
    const n = Math.min(MAX_ITEMS, c.items?.length || 5); const slot = a.w / n;
    const bars = Array.from({ length: n }, (_, i) => { const h = 120 * [0.5, 0.8, 0.6, 1, 0.7, 0.9][i]; return rect(a.x + i * slot + slot * 0.2, base - h, slot * 0.6, h, undefined, { backgroundColor: SHADE }); });
    return { els: [...head, ...bars, { type: "line", x: a.x, y: base, points: [[0, 0], [a.w, 0]] }], h: base - a.y };
  },
  bottomNav: (c, a) => row(items(c, ["Home", "Search", "Profile"]), a, 56),
};

/**
 * A device frame with the components stacked inside it top to bottom, scaled into the 900x600 area at the origin.
 * Fit rule ("below the fold is dropped"): at most 12 components; the first bottomNav is pinned to the frame's bottom; the
 * first component that would pass the bottom is dropped with everything after it, like content off a real screen.
 * Each component's first element keeps its spec in customData, so a drawing can go back to its tree (screenFromElements).
 */
export function wireframe(screen: Screen): SkeletonElement[] {
  const device: Device = screen.device === "desktop" ? "desktop" : "mobile";
  const f = FRAME[device];
  const comps = screen.components.filter((c) => c && Object.hasOwn(DRAW, c.type)).slice(0, MAX_COMPONENTS);
  const at = (y: number): At => ({ x: PAD, y, w: f.w - 2 * PAD });
  const drawn: (Drawn | undefined)[] = [];
  const pin = comps.findIndex((c) => c.type === "bottomNav");
  let bottom = f.h - PAD;
  if (pin >= 0) { const h = DRAW.bottomNav(comps[pin], at(0)).h; drawn[pin] = DRAW.bottomNav(comps[pin], at(bottom - h)); bottom -= h + GAP; }
  for (let i = 0, y = PAD; i < comps.length; i++) {
    const d = i === pin ? undefined : DRAW[comps[i].type](comps[i], at(y));
    if (d && y + d.h > bottom) break;
    if (d) { drawn[i] = d; y += d.h + GAP; }
  }
  const els: SkeletonElement[] = [rect(0, 0, f.w, f.h, undefined, { id: "frame", customData: { device } })];
  drawn.forEach((d, i) => d?.els.forEach((e, j) => els.push({ ...e, id: `c${i}-${j}`, ...(j === 0 ? { customData: { component: comps[i] } } : {}) })));
  return scale(els, Math.min(AREA.w / f.w, AREA.h / f.h));
}

/** Scales and rounds both corners, so boxes that did not overlap still don't. */
function scale(els: SkeletonElement[], k: number): SkeletonElement[] {
  const r = (v: number) => Math.round(v * k);
  return els.map((e) => ({ ...e, x: r(e.x), y: r(e.y),
    ...(e.width !== undefined ? { width: r(e.x + e.width) - r(e.x), height: r(e.y + e.height!) - r(e.y) } : {}),
    ...(Array.isArray(e.points) ? { points: (e.points as number[][]).map(([px, py]) => [r(e.x + px) - r(e.x), r(e.y + py) - r(e.y)]) } : {}) }));
}

/** #93 in lean mode: a drawing on the canvas back as a component tree. One the engine did not draw gives its labels as text. */
export function screenFromElements(elements: SkeletonElement[]): Screen {
  const data = (e: SkeletonElement) => (e.customData ?? {}) as { device?: string; component?: Component };
  const device: Device = elements.some((e) => data(e).device === "desktop") ? "desktop" : "mobile";
  const kept = elements.map((e) => data(e).component).filter((c): c is Component => !!c);
  if (kept.length) return { device, components: kept };
  const texts = [...elements].sort((a, b) => a.y - b.y).map((e) => e.label?.text ?? e.text).filter((t): t is string => !!t);
  return { device, components: texts.slice(0, MAX_COMPONENTS).map((label) => ({ type: "text", label })) };
}
