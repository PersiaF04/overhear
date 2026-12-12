// The shared Excalidraw canvas. Approved elements (room.canvas) are appended to the scene as they arrive.
import { useEffect, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import type { SkeletonElement } from "../../shared/contract.ts";
import type { PanelProps } from "../types.ts";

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
  const applied = useRef(room.canvas.length);
  const [initialData] = useState(() => ({
    elements: toElements(room.canvas),
    appState: { viewBackgroundColor: "#F4F4F1", currentItemFontFamily: 1 },
  }));

  useEffect(() => {
    if (!api || !initialData.elements.length) return;
    const t = setTimeout(() => api.scrollToContent(api.getSceneElements(), { fitToContent: true }), 300);
    return () => clearTimeout(t);
  }, [api, initialData]);

  useEffect(() => {
    if (!api) return;
    const total = room.canvas.length;
    if (total === applied.current) return;
    const fresh = total < applied.current ? room.canvas : room.canvas.slice(applied.current);
    const keep = total < applied.current ? [] : api.getSceneElements();
    const added = toElements(fresh);
    // Never part of local undo history: approved drawings belong to the room.
    api.updateScene({ elements: [...keep, ...added], captureUpdate: CaptureUpdateAction.NEVER });
    applied.current = total;
    if (added.length) api.scrollToContent(added, { fitToContent: true, animate: true });
  }, [api, room.version, room.canvas]);

  return (
    <div className="absolute inset-0 isolate">
      <Excalidraw excalidrawAPI={setApi} UIOptions={UI} theme="light" initialData={initialData} />
      {room.canvas.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-8">
          <p className="max-w-md rounded-md border border-line bg-panel px-5 py-4 text-center text-xl text-muted shadow-xs">
            Start listening and talk about your idea. Approved drawings land here.
          </p>
        </div>
      )}
    </div>
  );
}
