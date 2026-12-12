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
  const [src, setSrc] = useState<string | null>(null);
  const url = room.build.status === "live" ? room.build.url : undefined;
  const latest = room.build.versions?.at(-1)?.n;
  // Version links in the build timeline open a specific version here.
  useEffect(() => {
    const open = (e: Event) => setSrc(appSrc((e as CustomEvent<string>).detail));
    window.addEventListener("overhear:open-app", open);
    return () => window.removeEventListener("overhear:open-app", open);
  }, []);
  useEffect(() => {
    if (!src) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSrc(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [src]);
  if (!url) return null;
  const shown = src ?? appSrc(url);
  const version = Number(/\/v\/(\d+)\/?/.exec(shown)?.[1]) || latest;
  if (!src) return (
    <button className="btn btn-air fixed bottom-20 left-1/2 z-40 h-11 -translate-x-1/2 px-5 text-sm shadow-lg" onClick={() => setSrc(appSrc(url))}>
      Open the app
    </button>
  );
  return (
    <div role="dialog" aria-label="Your app" className="fixed inset-0 z-[60] flex flex-col bg-ground/95 p-0 md:p-6">
      <div className="flex items-center gap-3 border-b border-line bg-panel px-4 py-2 md:rounded-t-lg">
        <span className="size-2.5 rounded-full bg-air" aria-hidden />
        <span className="text-sm font-semibold">Your app{version ? ` · version ${version}` : ""}</span>
        <a className="ml-auto text-sm text-muted underline hover:text-ink" href={shown} target="_blank" rel="noopener noreferrer">Open in a new tab ↗</a>
        <button className="btn h-9 px-3 text-sm" onClick={() => setSrc(null)}>Close</button>
      </div>
      {/* Model-written page: scripts run, but it can't reach Overhear's storage or session. */}
      <iframe title="Your app" src={shown} sandbox="allow-scripts allow-forms allow-popups allow-modals"
        className="w-full flex-1 border-0 bg-white md:rounded-b-lg" />
    </div>
  );
}
