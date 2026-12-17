import { useEffect, useState } from "react";
import { TRIAL_LIMIT_MESSAGE, TRIAL_LIMIT_SIGNED_IN_MESSAGE, type SiteLinks } from "../../shared/contract.ts";
import { api, linkSignedIn } from "../../lib/api.ts";
import type { PanelProps } from "../types.ts";

/** #236 (docs/usage.md "Free trial"): once a trial room's free limit is used up, one line says so. While signing in
 * would raise the room's caps it says "Sign in to keep going", with a button that opens the sign-in menu; after that,
 * the line for raised caps and the pricing page when there is one. What the room made always stays.
 * It also links this browser's guest to the account once signed in (here, or back from Google or an emailed link):
 * that is what raises the caps. */
export function TrialNotice({ room, me }: PanelProps) {
  const [canSignIn, setCanSignIn] = useState(false);
  const [links, setLinks] = useState<SiteLinks>({});
  const guest = !!me && !me.userId && me.kind !== "shared-mic-speaker";

  useEffect(() => {
    if (!guest) return;
    const link = () => void api.me().then((u) => u ? linkSignedIn(room.id) : undefined).catch(() => {});
    link();
    addEventListener("overhear:signed-in", link);
    return () => removeEventListener("overhear:signed-in", link);
  }, [guest, room.id]);

  const capped = room.usage?.capped === "trial";
  useEffect(() => {
    if (!capped) return;
    void api.authProviders().then((o) => setCanSignIn(!!(o.providers.length || o.email || o.passkeys))).catch(() => {});
    void api.links().then(setLinks).catch(() => {});
  }, [capped]);

  if (!capped) return null;
  const raised = room.participants.some((p) => p.userId);
  return (
    <div role="status" className="fixed left-1/2 top-16 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-md border border-line bg-panel px-4 py-2 text-sm shadow-lg">
      <span>{raised ? TRIAL_LIMIT_SIGNED_IN_MESSAGE : TRIAL_LIMIT_MESSAGE}</span>
      {!raised && canSignIn && (
        <button className="shrink-0 rounded-md bg-air px-3 py-1 font-medium text-white"
          onClick={() => dispatchEvent(new Event("overhear:open-signin"))}>Sign in</button>
      )}
      {raised && links.pricing && <a href={links.pricing} target="_blank" rel="noreferrer" className="shrink-0 font-medium underline">See plans</a>}
    </div>
  );
}
