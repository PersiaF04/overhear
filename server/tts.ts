// Spoken lines via ElevenLabs (default) or a local Kokoro sidecar (OVERHEAR_TTS=local, #233). Keys stay on the server.
// No key, no sidecar URL, or the sidecar down: null, so the route answers 501 and the UI stays silent.
import { readFileSync } from "node:fs";

const VOICE = "JBFqnCBsd6RMkjVDRZzb"; // "George": warm British narrator, an ElevenLabs default voice
const MODEL = "eleven_flash_v2_5"; // lowest latency
const CACHE_MAX = 100;

/** ELEVENLABS_API_KEY from the environment, else from voice/.env (gitignored), read each time so it can be added live. */
export function elevenKey(env: NodeJS.ProcessEnv = process.env, envFile = "voice/.env"): string | undefined {
  if (env.ELEVENLABS_API_KEY) return env.ELEVENLABS_API_KEY;
  try {
    const line = readFileSync(envFile, "utf8").split(/\r?\n/).find((l) => l.startsWith("ELEVENLABS_API_KEY="));
    return line?.slice(19).trim() || undefined;
  } catch { return undefined; }
}

export type Speak = (text: string) => Promise<Buffer | null>;

/** Same line twice costs one call; misses (null) are not cached. */
function cached(fetchLine: Speak): Speak {
  const cache = new Map<string, Buffer>();
  return async (text) => {
    const hit = cache.get(text);
    if (hit) return hit;
    const audio = await fetchLine(text);
    if (!audio) return null;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(text, audio);
    return audio;
  };
}

/** Returns mp3 bytes, or null when no key is set. */
export function createTts(key: () => string | undefined = elevenKey, fetcher: typeof fetch = fetch): Speak {
  const line = cached(async (text) => {
    const voice = process.env.ELEVENLABS_VOICE_ID || VOICE;
    const res = await fetcher(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key() ?? "", "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: MODEL }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
  return async (text) => key() ? line(text) : null;
}

/** The local sidecar (voice/tts_server.py): POST {text} to `${url}/speak`. Unset, down or erroring: null, never a throw. */
export function createLocalTts(url: () => string | undefined = () => process.env.OVERHEAR_TTS_URL, fetcher: typeof fetch = fetch, timeoutMs = 20_000): Speak {
  const line = cached(async (text) => {
    try {
      const res = await fetcher(`${url()!.replace(/\/+$/, "")}/speak`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      console.warn(`local TTS: sidecar answered ${res.status}`);
    } catch (e) { console.warn(`local TTS: sidecar unreachable (${(e as Error).message})`); }
    return null;
  });
  return async (text) => url() ? line(text) : null;
}

/** OVERHEAR_TTS=local uses the sidecar at OVERHEAR_TTS_URL; anything else, ElevenLabs. */
export function ttsFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Speak {
  return env.OVERHEAR_TTS === "local" ? createLocalTts(() => env.OVERHEAR_TTS_URL, fetcher) : createTts(() => elevenKey(env), fetcher);
}

/** The sidecar sends WAV (no LGPL mp3 encoder needed); ElevenLabs sends mp3. A WAV file starts with "RIFF". */
export function audioType(audio: Buffer): string {
  return audio.subarray(0, 4).toString("latin1") === "RIFF" ? "audio/wav" : "audio/mpeg";
}
