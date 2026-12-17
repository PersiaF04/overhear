// The shared Excalidraw canvas. Approved elements (room.canvas) are appended to the scene as they arrive.
import { useEffect, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import type { SkeletonElement } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";
import { reconcileScene } from "./reconcile.ts";

type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

/** Excalidraw treats a zero width/height as 100 when it builds arrow points, so give lines explicit points. */
const withPoints = (els: SkeletonElement[]) => els.map((e) =>
  (e.type === "arrow" || e.type === "line") && !e.points ? { ...e, points: [[0, 0], [e.width ?? 0, e.height ?? 0]] } : e);

const UI = {
  canvasActions: {
    changeViewBackgroundColor: false, clearCanvas: false, export: false,
    loadScene: false, saveToActiveFile: false, toggleTheme: false, saveAsImage: false,
  },
  tools: { image: false },
} as const;

/** Converts agent skeletons, dropping any element Excalidraw can't convert instead of crashing the room. */
function toElements(skeletons: unknown[]) {
  try {
    return convertToExcalidrawElements(withPoints(skeletons as never) as Skeletons, { regenerateIds: false });
  } catch {
    // Find the skeletons that throw alone, then convert the rest together so arrow bindings still resolve.
    const ok = skeletons.filter((one) => {
      try { convertToExcalidrawElements(withPoints([one] as never) as Skeletons, { regenerateIds: false }); return true; } catch { return false; }
    });
    try { return convertToExcalidrawElements(withPoints(ok as never) as Skeletons, { regenerateIds: false }); } catch { return []; }
  }
}

export function SharedCanvas({ room }: PanelProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  // Excalidraw loads initialData after the API is ready, so the canvas present at mount goes in there.
  const [initialData] = useState(() => ({
    elements: toElements(room.canvas),
    appState: { viewBackgroundColor: "#F4F4F1", currentItemFontFamily: 1 },
  }));
  // Ids of the server elements currently on the scene; anything else on the scene is local and stays.
  const applied = useRef(new Set(initialData.elements.map((e) => e.id)));
  const lastSnapshot = useRef(JSON.stringify(room.canvas));

  useEffect(() => {
    if (!api || !initialData.elements.length) return;
    const t = setTimeout(() => api.scrollToContent(api.getSceneElements(), { fitToContent: true }), 300);
    return () => clearTimeout(t);
  }, [api, initialData]);

  useEffect(() => {
    if (!api) return;
    const snapshot = JSON.stringify(room.canvas);
    if (snapshot === lastSnapshot.current) return;
    lastSnapshot.current = snapshot;
    // Convert the whole snapshot so arrow bindings resolve; reconcile by id so approved
    // revisions replace in place (equal/greater/fewer counts all work) and local elements stay.
    const next = toElements(room.canvas);
    const { elements, added } = reconcileScene(api.getSceneElements(), applied.current, next);
    applied.current = new Set(next.map((e) => e.id));
    // Never part of local undo history: approved drawings belong to the room.
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    if (added.length) api.scrollToContent(added, { fitToContent: true, animate: true });
  }, [api, room.version, room.canvas]);

  return (
    <div className="absolute inset-0 isolate">
      <Excalidraw excalidrawAPI={setApi} UIOptions={UI} theme="light" initialData={initialData} />
      {room.canvas.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-8">
          <p className="max-w-md rounded-md border border-line bg-panel px-5 py-4 text-center text-xl text-muted shadow-xs">
            Start listening and talk about your idea. Drawings land here as you talk.
          </p>
        </div>
      )}
    </div>
  );
}
