import { useEffect, useState } from "react";
import type { PanelProps } from "../types.ts";

/** Same-origin path for apps the laptop hosts (works on Vercel via its /apps rewrite); full URL otherwise. */
export function appSrc(url: string): string {
  try {
    const u = new URL(url, window.location.href);
    return u.pathname.startsWith("/apps/") ? u.pathname + u.search : u.href;
  } catch { return url; }
}

/** When the built app is live: an "Open the app" button that shows it full-size inside Overhear. */
export function LiveApp({ room }: PanelProps) {
  const [open, setOpen] = useState(false);
  const url = room.build.status === "live" ? room.build.url : undefined;
  const version = room.build.versions?.at(-1)?.n;
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  if (!url) return null;
  if (!open) return (
    <button className="btn btn-air fixed bottom-20 left-1/2 z-40 h-11 -translate-x-1/2 px-5 text-sm shadow-lg" onClick={() => setOpen(true)}>
      Open the app
    </button>
  );
  return (
    <div role="dialog" aria-label="Your app" className="fixed inset-0 z-[60] flex flex-col bg-ground/95 p-0 md:p-6">
      <div className="flex items-center gap-3 border-b border-line bg-panel px-4 py-2 md:rounded-t-lg">
        <span className="size-2.5 rounded-full bg-air" aria-hidden />
        <span className="text-sm font-semibold">Your app{version ? ` · version ${version}` : ""}</span>
        <a className="ml-auto text-sm text-muted underline hover:text-ink" href={url} target="_blank" rel="noopener noreferrer">Open in a new tab ↗</a>
        <button className="btn h-9 px-3 text-sm" onClick={() => setOpen(false)}>Close</button>
      </div>
      {/* Model-written page: scripts run, but it can't reach Overhear's storage or session. */}
      <iframe title="Your app" src={appSrc(url)} sandbox="allow-scripts allow-forms allow-popups allow-modals"
        className="w-full flex-1 border-0 bg-white md:rounded-b-lg" />
    </div>
  );
}
