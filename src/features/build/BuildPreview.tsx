// The app as it's being written: a live thumbnail that refetches when the preview version bumps.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";

// The app is rendered at a desktop size, then shrunk to fit the rail.
const BASE_W = 1200;
const BASE_H = 750;

export function BuildPreview({ roomId, rev }: { roomId: string; rev: number | undefined }) {
  const [html, setHtml] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);

  useEffect(() => {
    if (!rev) return;
    let live = true;
    api.buildPreview(roomId).then((h) => { if (live && h) setHtml(h); }).catch(() => {});
    return () => { live = false; };
  }, [roomId, rev]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!rev && !html) return null;
  const scale = w ? Math.min(1, w / BASE_W) : 0.25;
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={box} className="relative overflow-hidden rounded-md border border-line bg-white"
        style={{ height: Math.round(BASE_H * scale) }}>
        {html
          ? <iframe title="The app so far" srcDoc={html} sandbox="allow-scripts" tabIndex={-1}
              className="pointer-events-none absolute left-0 top-0 origin-top-left"
              style={{ width: BASE_W, height: BASE_H, transform: `scale(${scale})` }} />
          : <p className="grid h-full place-items-center text-sm text-muted">Preview appears here…</p>}
      </div>
      {html && (
        <button type="button" className="self-end text-sm text-muted underline" onClick={() => setBig(true)}>
          Bigger
        </button>
      )}
      {big && html && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-4" role="dialog" aria-modal="true"
          onClick={() => setBig(false)}>
          <div className="relative h-full w-full max-w-5xl overflow-hidden rounded-md bg-white" onClick={(e) => e.stopPropagation()}>
            <iframe title="The app so far, bigger" srcDoc={html} sandbox="allow-scripts" className="h-full w-full" />
            <button type="button" className="btn absolute right-3 top-3" onClick={() => setBig(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
