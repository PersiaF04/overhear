// Centre of the room. Lane #3 mounts the shared Excalidraw canvas here.
import type { PanelProps } from "../types.ts";

export function CanvasArea(_props: PanelProps) {
  return (
    <div className="grid h-full place-items-center text-muted">
      Start listening and talk about your idea. Approved drawings land here.
    </div>
  );
}
