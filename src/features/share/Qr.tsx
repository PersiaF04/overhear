// A QR code of a URL, ink on white, rendered to a data URL.
import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function Qr({ url, size, label }: { url: string; size: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(url, { width: size * 2, margin: 1, color: { dark: "#15171C", light: "#FFFFFF" } })
      .then((s) => { if (live) setSrc(s); }, () => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [url, size]);
  return src
    ? <img src={src} width={size} height={size} alt={label} className="max-w-none shrink-0 rounded-sm border border-line bg-white" />
    : <div style={{ width: size, height: size }} className="rounded-sm border border-line bg-white" />;
}
