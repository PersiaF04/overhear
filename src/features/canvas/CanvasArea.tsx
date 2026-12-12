// Centre of the room: the shared Excalidraw canvas.
import type { PanelProps } from "../types.ts";
import { SharedCanvas } from "./SharedCanvas.tsx";

export function CanvasArea(props: PanelProps) {
  return <SharedCanvas {...props} />;
}
