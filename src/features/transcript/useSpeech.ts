// Browser speech recognition (Chrome's Web Speech API): final lines go to the room as utterances.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api.ts";

interface Rec {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
}
type RecCtor = new () => Rec;

const Ctor: RecCtor | undefined = typeof window === "undefined" ? undefined
  : ((window as unknown as Record<string, RecCtor | undefined>).SpeechRecognition
    ?? (window as unknown as Record<string, RecCtor | undefined>).webkitSpeechRecognition);

export function useSpeech(roomId: string, participantId: string | null) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Rec | null>(null);
  const want = useRef(false);

  const send = useCallback((text: string) => {
    const t = text.trim();
    if (!t || !participantId) return;
    api.utterance(roomId, participantId, t).catch((e: Error) => setError(e.message));
  }, [roomId, participantId]);

  const report = useCallback((on: boolean) => {
    if (participantId) api.listening(roomId, participantId, on).catch(() => {});
  }, [roomId, participantId]);

  const deafUntil = useRef(0);

  const stop = useCallback(() => {
    want.current = false;
    rec.current?.stop();
    rec.current = null;
    setListening(false);
    setInterim("");
    report(false);
  }, [report]);

  const start = useCallback(() => {
    if (!Ctor || !participantId) return;
    setError(null);
    const r = new Ctor();
    r.continuous = true; r.interimResults = true; r.lang = "en-GB";
    r.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (deafUntil.current) continue;
        if (res.isFinal) send(res[0].transcript); else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("Microphone blocked. Allow mic access in the address bar, then try again, or type instead.");
        stop();
      } else if (e.error !== "no-speech" && e.error !== "aborted") setError(`Speech error: ${e.error}`);
    };
    r.onend = () => {
      if (want.current && rec.current === r) { try { r.start(); } catch { stop(); } }
    };
    rec.current = r; want.current = true;
    try { r.start(); setListening(true); report(true); } catch (e) { setError((e as Error).message); stop(); }
  }, [participantId, send, report, stop]);

  // Unmounting doesn't report a stop: on a phone, opening Approve unmounts this, and the person must still count as
  // present to vote (#200 review). Their device clears on Stop or when the room stream closes.
  useEffect(() => () => { want.current = false; rec.current?.stop(); }, []);

  // While the helper speaks (spoken mode), and for a moment after, drop what the mic hears: it is the helper's own voice.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      clearTimeout(timer);
      if ((e as CustomEvent<boolean>).detail) deafUntil.current = Infinity;
      else timer = setTimeout(() => { deafUntil.current = 0; }, 800);
    };
    window.addEventListener("overhear:speaking", on);
    return () => { window.removeEventListener("overhear:speaking", on); clearTimeout(timer); };
  }, []);

  return { supported: !!Ctor, listening, interim, error, start, stop, send };
}

export type Speech = ReturnType<typeof useSpeech>;
