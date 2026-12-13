import { authHeaders } from "../../lib/api.ts";
// One queue of short spoken lines in an ElevenLabs voice (via the server): no overlap, one line per ~3 s,
// no repeats within 30 s. Emits "overhear:speaking" so speech recognition can pause meanwhile.
const GAP_MS = 3000;
const REPEAT_MS = 30_000;
const queue: string[] = [];
const recent = new Map<string, number>();
let busy = false;
/** Chrome refuses speech before the first user gesture; hold the queue until one. */
let blocked = false;
let lastStart = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Who is asking: the server only speaks for members of the room. */
let target: { roomId: string; participantId: string } | null = null;
/** Set once the server says it has no voice; we then stay silent (never the robotic browser voice). */
let unavailable = false;
let audio: HTMLAudioElement | null = null;

const supported = () => typeof window !== "undefined" && typeof Audio !== "undefined" && !unavailable && !!target;
const emit = (speaking: boolean) => window.dispatchEvent(new CustomEvent("overhear:speaking", { detail: speaking }));

export function setVoiceTarget(roomId: string, participantId: string | undefined) {
  target = participantId ? { roomId, participantId } : null;
}

export function say(text: string) {
  if (!supported()) return;
  const now = Date.now();
  if (now - (recent.get(text) ?? -Infinity) < REPEAT_MS) return;
  recent.set(text, now);
  queue.push(text);
  pump();
}

export function hush() {
  queue.length = 0;
  clearTimeout(timer);
  audio?.pause();
}

const unblock = () => {
  window.removeEventListener("keydown", unblock);
  window.removeEventListener("click", unblock);
  blocked = false;
  lastStart = 0;
  pump();
};

async function fetchLine(text: string): Promise<string | null> {
  const t = target!;
  const res = await fetch(`/api/rooms/${encodeURIComponent(t.roomId)}/tts`, {
    method: "POST", headers: authHeaders(`/api/rooms/${encodeURIComponent(t.roomId)}/tts`), body: JSON.stringify({ participantId: t.participantId, text }),
  });
  if (res.status === 501) { unavailable = true; console.info("Overhear voice: no ElevenLabs key on the server, staying silent"); return null; }
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}

function pump() {
  if (busy || blocked || !queue.length || !supported()) return;
  const wait = lastStart + GAP_MS - Date.now();
  if (wait > 0) { clearTimeout(timer); timer = setTimeout(pump, wait); return; }
  const text = queue.shift()!;
  busy = true;
  lastStart = Date.now();
  let done = false;
  let url: string | null = null;
  const finish = () => {
    if (done) return; done = true; busy = false;
    if (url) URL.revokeObjectURL(url);
    emit(false); pump();
  };
  // Never let the queue stall on a slow network or a dropped "ended" event.
  setTimeout(finish, 8000 + text.length * 120);
  fetchLine(text).then((u) => {
    if (!u || done) return finish();
    url = u;
    audio = new Audio(u);
    audio.onended = finish;
    audio.onerror = finish;
    emit(true);
    audio.play().catch((e: DOMException) => {
      if (e.name === "NotAllowedError" && !done) {
        // Browsers refuse sound before the first click or key press: hold the line until one.
        queue.unshift(text);
        blocked = true;
        window.addEventListener("keydown", unblock);
        window.addEventListener("click", unblock);
      }
      finish();
    });
  }, finish);
}
