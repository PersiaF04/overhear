// Quiet "Voice on/off" button; mounting it turns spoken mode on for this browser.
import type { PanelProps } from "../types.ts";
import { useSpokenMode } from "./useSpokenMode.ts";

export function SpokenToggle({ room, me }: PanelProps) {
  const { on, toggle } = useSpokenMode(room, me);
  return (
    <button onClick={toggle} aria-pressed={on} title={on ? "The helper speaks updates aloud" : "The helper is silent"}
      className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1 text-sm text-muted hover:bg-ground hover:text-ink">
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M11 5 6 9H3v6h3l5 4V5z" />
        {on ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /> : <path d="m16 9 6 6m0-6-6 6" />}
      </svg>
      Voice {on ? "on" : "off"}
    </button>
  );
}
