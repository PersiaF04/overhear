// Static SVG preview of a proposal's elements: cheaper than a live Excalidraw per card.
import { memo, useEffect, useRef } from "react";
import { convertToExcalidrawElements, exportToSvg } from "@excalidraw/excalidraw";
import type { Proposal, SkeletonElement } from "../../shared/contract.ts";

type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

/** Same fix as the shared canvas: give arrows and lines explicit points. */
const withPoints = (els: SkeletonElement[]) => els.map((e) =>
  (e.type === "arrow" || e.type === "line") && !e.points ? { ...e, points: [[0, 0], [e.width ?? 0, e.height ?? 0]] } : e);

/** SVG for any element list; `cacheKey` pins it so room polls don't re-export (elements are fixed per proposal). */
function Elements({ elements, label, cacheKey, h = "h-[160px]" }: { elements: SkeletonElement[]; label: string; cacheKey: string; h?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    // Agent output can be malformed; convert inside the promise so a bad drawing only breaks its own preview.
    Promise.resolve().then(() => exportToSvg({
      elements: convertToExcalidrawElements(withPoints(elements) as Skeletons, { regenerateIds: false }),
      files: null, exportPadding: 12,
      appState: { exportBackground: true, viewBackgroundColor: "#ffffff" },
    })).then((svg: SVGSVGElement) => {
      if (!live || !box.current) return;
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.setAttribute("class", "h-full w-full");
      box.current.replaceChildren(svg);
    }).catch(() => { if (live && box.current) box.current.textContent = "Preview unavailable"; });
    return () => { live = false; };
  }, [cacheKey]); // oxlint-disable-line react-hooks/exhaustive-deps

  if (!elements.length) return null;
  return <div ref={box} aria-label={label} role="img"
    className={`grid ${h} place-items-center overflow-hidden rounded-sm border border-line bg-white text-sm text-muted`} />;
}
const ElementsPreview = memo(Elements, (a, b) => a.cacheKey === b.cacheKey);

function Preview({ proposal }: { proposal: Proposal }) {
  return <ElementsPreview elements={proposal.elements} label={`Preview of ${proposal.title}`} cacheKey={proposal.id} />;
}
export const ProposalPreview = memo(Preview, (a, b) => a.proposal.id === b.proposal.id);

/** A revision card shows the drawing as it is and as proposed, side by side. */
export function BeforeAfter({ proposal: p }: { proposal: Proposal }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <figure className="min-w-0">
        <ElementsPreview elements={p.before ?? []} label={`${p.title}, as it is now`} cacheKey={`${p.id}-before`} h="h-[110px]" />
        <figcaption className="pt-0.5 text-center text-xs text-muted">Now</figcaption>
      </figure>
      <figure className="min-w-0">
        <ElementsPreview elements={p.elements} label={`${p.title}, after the change`} cacheKey={`${p.id}-after`} h="h-[110px]" />
        <figcaption className="pt-0.5 text-center text-xs text-muted">After</figcaption>
      </figure>
    </div>
  );
}
