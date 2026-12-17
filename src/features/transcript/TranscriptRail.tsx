// Left rail: the Start listening button and the live, speaker-coloured transcript.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PanelProps } from "../types.ts";
import { useSpeech, type Speech } from "./useSpeech.ts";
import { linkify } from "../../lib/linkify.ts";
import { speakerLabel } from "./speakerLabel.ts";

const Mic = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

function Line({ text }: { text: string }) {
  return (
    <p className="leading-snug break-words">
      {linkify(text).map((p, i) => "url" in p ? (
        <a key={i} href={p.url} target="_blank" rel="noopener noreferrer" title={p.url}
          className="my-0.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-line bg-ground px-2 py-0.5 align-middle text-sm hover:border-air">
          {/* A local link icon: fetching favicons from a third party would tell it which sites the team looks at (#44). */}
          <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className="shrink-0 text-muted">
            <circle cx="8" cy="8" r="6.5" /><path d="M1.5 8h13M8 1.5c2 2 2.8 4.2 2.8 6.5S10 12.5 8 14.5M8 1.5C6 3.5 5.2 5.7 5.2 8S6 12.5 8 14.5" />
          </svg>
          <span className="font-semibold text-ink">{p.host}</span>
          {p.path !== "/" && <span className="truncate text-muted">{p.path.length > 28 ? p.path.slice(0, 27) + "…" : p.path}</span>}
        </a>
      ) : <span key={i}>{p.text}</span>)}
    </p>
  );
}

export function TranscriptRail({ room, me, speech: shared }: PanelProps & { speech?: Speech }) {
  // #203: on phones the session is hoisted to PhoneRoom so switching tabs doesn't drop the mic;
  // the unstarted inner instance here only exists for when no shared one is passed.
  const own = useSpeech(room.id, me?.id ?? null);
  const speech = shared ?? own;
  const [typing, setTyping] = useState(!speech.supported);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const colors = new Map(room.participants.map((p) => [p.id, p.color]));

  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [room.transcript.at(-1)?.id, speech.interim]);

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    speech.send(e.currentTarget.value);
    e.currentTarget.value = "";
  }

  return (
    <section className="flex h-full flex-col">
      <div className="flex flex-col gap-2 border-b border-line p-4">
        {speech.supported ? (
          <button className="btn btn-air h-14 w-full gap-2 text-base" disabled={!me}
            onClick={speech.listening ? speech.stop : speech.start}>
            {speech.listening
              ? <><span className="size-2.5 animate-pulse rounded-full bg-white" />Listening… tap to stop</>
              : <><Mic />Start listening</>}
          </button>
        ) : (
          <p className="rounded-md border border-line bg-ground p-3 text-sm">
            This browser can't transcribe speech. Open the room in Chrome, or type your lines below.
          </p>
        )}
        <p className="text-sm text-muted">Chrome asks for your mic once. Everyone at the table joins on their own laptop.</p>
        {speech.error && <p role="alert" className="text-sm text-air">{speech.error}</p>}
        {speech.supported && (
          <button className="self-start text-sm text-muted underline" onClick={() => setTyping(!typing)}>
            {typing ? "Hide typing" : "Type instead"}
          </button>
        )}
        {typing && <input className="field h-10" maxLength={2000} placeholder="Type a line, press Enter" disabled={!me} onKeyDown={onKey} />}
      </div>
      <h2 className="panel-title">Transcript</h2>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {room.transcript.length === 0 && !speech.interim && (
          <p className="text-sm text-muted">Start listening and talk about your idea.</p>
        )}
        <ol className="flex flex-col gap-2">
          {room.transcript.map((u) => (
            <li key={u.id} className={`${u.directive && !u.ignored ? "border-l-2 border-air pl-2" : ""} ${u.ignored ? "opacity-45" : ""}`}>
              <span className="text-sm font-semibold" style={{ color: colors.get(u.speakerId) ?? "var(--color-muted)" }}>
                {speakerLabel(room, u.speakerId, u.speakerName)}
              </span>
              {u.directive && !u.ignored && <span className="ml-2 text-xs font-semibold tracking-wide text-air uppercase">steering</span>}
              {u.ignored && <span className="ml-2 text-xs font-semibold tracking-wide text-muted uppercase">muted · agents ignore</span>}
              <Line text={u.text} />
            </li>
          ))}
          {speech.interim && me && (
            <li><span className="text-sm font-semibold" style={{ color: me.color }}>{speakerLabel(room, me.id, me.name)}</span>
              <p className="leading-snug text-muted italic">{speech.interim}</p></li>
          )}
        </ol>
      </div>
    </section>
  );
}
