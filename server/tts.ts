// Spoken lines via ElevenLabs: the key stays on the server; browsers get audio/mpeg. No key: 501, and the UI stays silent.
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

/** Returns mp3 bytes, or null when no key is set. Same line twice costs one call. */
export function createTts(key: () => string | undefined = elevenKey, fetcher: typeof fetch = fetch): Speak {
  const cache = new Map<string, Buffer>();
  return async (text) => {
    const k = key();
    if (!k) return null;
    const hit = cache.get(text);
    if (hit) return hit;
    const voice = process.env.ELEVENLABS_VOICE_ID || VOICE;
    const res = await fetcher(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": k, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: MODEL }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}`);
    const audio = Buffer.from(await res.arrayBuffer());
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(text, audio);
    return audio;
  };
}
