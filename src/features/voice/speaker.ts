// One queue of short spoken lines via window.speechSynthesis: no overlap, one line per ~3 s,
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

const supported = () => typeof window !== "undefined" && "speechSynthesis" in window;
const emit = (speaking: boolean) => window.dispatchEvent(new CustomEvent("overhear:speaking", { detail: speaking }));

function pickVoice(): SpeechSynthesisVoice | undefined {
  // Natural/cloud voices (Edge "Sonia Online (Natural)", Chrome "Google UK English") beat the robotic local
  // Windows ones (Hazel, David, Zira) whatever their accent; British English breaks ties.
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|online|premium|enhanced/i.test(v.name) ? 4 : 0) + (/^google/i.test(v.name) ? 3 : 0) +
    (v.localService === false ? 1 : 0) + (/^en[-_]GB/i.test(v.lang) ? 2 : 0) - (/hazel|david|zira|mark/i.test(v.name) ? 3 : 0);
  return speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)).sort((a, b) => score(b) - score(a))[0];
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
  if (supported()) speechSynthesis.cancel();
}

const unblock = () => {
  window.removeEventListener("keydown", unblock);
  window.removeEventListener("click", unblock);
  blocked = false;
  lastStart = 0;
  pump();
};

function pump() {
  if (busy || blocked || !queue.length) return;
  const wait = lastStart + GAP_MS - Date.now();
  if (wait > 0) { clearTimeout(timer); timer = setTimeout(pump, wait); return; }
  const u = new SpeechSynthesisUtterance(queue.shift()!);
  const voice = pickVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = 1.05;
  busy = true;
  lastStart = Date.now();
  let done = false;
  const finish = () => { if (done) return; done = true; busy = false; emit(false); pump(); };
  u.onend = finish;
  u.onerror = (e) => {
    if (e.error === "not-allowed" && !done) {
      queue.unshift(u.text);
      blocked = true;
      window.addEventListener("keydown", unblock);
      window.addEventListener("click", unblock);
    }
    finish();
  };
  // Some browsers drop onend; never let the queue stall.
  setTimeout(finish, 4000 + u.text.length * 120);
  emit(true);
  speechSynthesis.speak(u);
}
