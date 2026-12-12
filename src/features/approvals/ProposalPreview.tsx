// Static SVG preview of a proposal's elements: cheaper than a live Excalidraw per card.
import { memo, useEffect, useRef } from "react";
import { convertToExcalidrawElements, exportToSvg } from "@excalidraw/excalidraw";
import type { Proposal, SkeletonElement } from "../../shared/contract.ts";

type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

/** Same fix as the shared canvas: give arrows and lines explicit points. */
const withPoints = (els: SkeletonElement[]) => els.map((e) =>
  (e.type === "arrow" || e.type === "line") && !e.points ? { ...e, points: [[0, 0], [e.width ?? 0, e.height ?? 0]] } : e);

function Preview({ proposal }: { proposal: Proposal }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    // Agent output can be malformed; convert inside the promise so a bad drawing only breaks its own preview.
    Promise.resolve().then(() => exportToSvg({
      elements: convertToExcalidrawElements(withPoints(proposal.elements) as Skeletons, { regenerateIds: false }),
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
    // Elements are fixed per proposal, so the id is enough.
  }, [proposal.id]); // oxlint-disable-line react-hooks/exhaustive-deps

  if (!proposal.elements.length) return null;
  return <div ref={box} aria-label={`Preview of ${proposal.title}`} role="img"
    className="grid h-[160px] place-items-center overflow-hidden rounded-sm border border-line bg-white text-sm text-muted" />;
}

export const ProposalPreview = memo(Preview, (a, b) => a.proposal.id === b.proposal.id);
