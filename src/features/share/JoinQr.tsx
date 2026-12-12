// Top-bar button that opens a large QR of the room link, so people can join from their phones.
import { useEffect, useRef, useState } from "react";
import { Qr } from "./Qr.tsx";

export function JoinQr({ roomId }: { roomId: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Show a QR code to join"
        className="rounded-md border border-line px-3 py-1 text-sm font-medium hover:bg-ground">QR</button>
      {open && (
        <div role="dialog" aria-label="Join this room"
          className="absolute left-0 top-full z-50 mt-2 flex w-max flex-col items-center gap-2 rounded-md border border-line bg-panel p-4 shadow-lg">
          <Qr url={`${location.origin}/r/${roomId}`} size={220} label={`QR code to join room ${roomId}`} />
          <p className="text-sm font-medium">Scan to join this room</p>
          <p className="font-mono text-sm tracking-[0.2em] text-muted">{roomId}</p>
          {/^(localhost|127\.|\[::1\])/.test(location.hostname) && (
            <p className="max-w-[220px] text-center text-xs text-air">This is a localhost link; phones need the network or public address.</p>
          )}
        </div>
      )}
    </div>
  );
}
