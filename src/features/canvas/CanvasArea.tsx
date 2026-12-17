// Centre of the room: the shared Excalidraw canvas, plus a one-time hint for getting around.
import { useState } from "react";
import type { PanelProps } from "../types.ts";
import { SharedCanvas } from "./SharedCanvas.tsx";

const KEY = "overhear:canvas-hint";

export function CanvasArea(props: PanelProps) {
  const [showHint, setShowHint] = useState(() => {
    try { return !localStorage.getItem(KEY); } catch { return false; }
  });
  const dismiss = () => {
    try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ }
    setShowHint(false);
  };
  return (
    <div className="relative h-full">
      <SharedCanvas {...props} />
      {showHint && (
        <button type="button" onClick={dismiss} title="Got it"
          className="absolute bottom-16 left-1/2 z-20 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-panel px-3.5 py-1.5 text-sm text-muted shadow-sm">
          Drag to move · scroll to zoom · drawings land here as you talk
          <span aria-hidden className="text-ink">×</span>
        </button>
      )}
    </div>
  );
}
