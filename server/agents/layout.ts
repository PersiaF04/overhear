// Places a new drawing in free canvas space and gives its elements stable, unique ids.
import type { SkeletonElement } from "../../src/shared/contract.ts";

export const COLUMN = 1000;

export interface Box { x: number; y: number; w: number; h: number }

export function bbox(el: SkeletonElement): Box {
  const pts = Array.isArray(el.points) ? (el.points as [number, number][]) : [];
  if (pts.length) {
    const xs = pts.map((p) => el.x + p[0]); const ys = pts.map((p) => el.y + p[1]);
    const x = Math.min(...xs); const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  const fs = el.fontSize ?? 20;
  const w = el.width ?? (el.text ? el.text.length * fs * 0.6 : 0);
  const h = el.height ?? (el.text ? fs * 1.25 : 0);
  return { x: el.x, y: el.y, w, h };
}

/** Top-left of the first free 1000px column to the right of everything already drawn. */
export function chooseOrigin(occupied: SkeletonElement[]): { x: number; y: number } {
  if (!occupied.length) return { x: 0, y: 0 };
  const right = Math.max(...occupied.map((e) => { const b = bbox(e); return b.x + b.w; }));
  return { x: Math.floor(right / COLUMN + 1) * COLUMN, y: 0 };
}

/** #93: top-left corner of a drawing already on the canvas, where its next version goes. */
export function topLeft(elements: SkeletonElement[]): { x: number; y: number } {
  return { x: Math.min(...elements.map((e) => bbox(e).x)), y: Math.min(...elements.map((e) => bbox(e).y)) };
}

/** Shifts a drawing so its top-left sits at origin and prefixes every id; arrow bindings follow. */
export function placeElements(elements: SkeletonElement[], origin: { x: number; y: number }, prefix: string): SkeletonElement[] {
  if (!elements.length) return [];
  const minX = Math.min(...elements.map((e) => bbox(e).x));
  const minY = Math.min(...elements.map((e) => bbox(e).y));
  const ids = new Map<string, string>();
  elements.forEach((e, i) => { if (e.id) ids.set(e.id, `${prefix}-${i}`); });
  return elements.map((e, i) => {
    const out: SkeletonElement = { ...e, id: `${prefix}-${i}`, x: e.x - minX + origin.x, y: e.y - minY + origin.y };
    for (const end of ["start", "end"] as const) {
      const ref = e[end]?.id;
      if (ref === undefined) continue;
      const mapped = ids.get(ref);
      if (mapped) out[end] = { id: mapped }; else delete out[end];
    }
    return out;
  });
}
