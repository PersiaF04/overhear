// The shared Excalidraw canvas. Approved elements (room.canvas) are appended to the scene as they arrive.
import { useEffect, useRef, useState } from "react";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import type { PanelProps } from "../types.ts";

type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

const UI = {
  canvasActions: {
    changeViewBackgroundColor: false, clearCanvas: false, export: false,
    loadScene: false, saveToActiveFile: false, toggleTheme: false, saveAsImage: false,
  },
  tools: { image: false },
} as const;

export function SharedCanvas({ room }: PanelProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const applied = useRef(0);

  useEffect(() => {
    if (!api) return;
    const total = room.canvas.length;
    if (total === applied.current) return;
    const fresh = total < applied.current ? room.canvas : room.canvas.slice(applied.current);
    const keep = total < applied.current ? [] : api.getSceneElements();
    const added = convertToExcalidrawElements(fresh as Skeletons, { regenerateIds: false });
    api.updateScene({ elements: [...keep, ...added] });
    applied.current = total;
    if (added.length) api.scrollToContent(added, { fitToContent: true, animate: true });
  }, [api, room.version, room.canvas]);

  return (
    <div className="absolute inset-0 isolate">
      <Excalidraw excalidrawAPI={setApi} UIOptions={UI} theme="light"
        initialData={{ appState: { viewBackgroundColor: "#F4F4F1", currentItemFontFamily: 1 } }} />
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
