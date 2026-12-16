import { test } from "node:test";
import assert from "node:assert/strict";
import { audioType, createLocalTts, createTts, elevenKey, ttsFromEnv } from "./tts.ts";

test("createTts: null without a key; calls ElevenLabs once per line", async () => {
  assert.equal(await createTts(() => undefined)("hi"), null);
  const calls: string[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push(`${url} ${(init.headers as Record<string, string>)["xi-api-key"]}`);
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  }) as unknown as typeof fetch;
  const speak = createTts(() => "k1", fake);
  assert.deepEqual([...(await speak("Your app is live"))!], [1, 2, 3]);
  await speak("Your app is live");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /text-to-speech\/.+ k1$/);
});

test("createTts: an ElevenLabs error throws", async () => {
  const fake = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(createTts(() => "k", fake)("x"), /ElevenLabs 401/);
});

test("elevenKey: env first, else the voice/.env line, else none", () => {
  assert.equal(elevenKey({ ELEVENLABS_API_KEY: "e" }), "e");
  assert.equal(elevenKey({}, "does-not-exist.env"), undefined);
});

const WAV = Buffer.from("RIFF\0\0\0\0WAVEfmt ");

test("createLocalTts: posts {text} to the sidecar's /speak once per line", async () => {
  const calls: string[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push(`${url} ${init.body}`);
    return new Response(new Uint8Array(WAV), { status: 200 });
  }) as unknown as typeof fetch;
  const speak = createLocalTts(() => "http://tts:8788/", fake);
  assert.deepEqual(await speak("Your app is live"), WAV);
  await speak("Your app is live");
  assert.deepEqual(calls, ['http://tts:8788/speak {"text":"Your app is live"}']);
  assert.equal(audioType(WAV), "audio/wav");
  assert.equal(audioType(Buffer.from([0xff, 0xf3])), "audio/mpeg");
});

test("createLocalTts: no URL, sidecar down or erroring: null (silent), never a throw, and nothing cached", async () => {
  let up = false;
  const fake = (async () => {
    if (!up) throw new Error("ECONNREFUSED");
    return new Response(new Uint8Array(WAV), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await createLocalTts(() => undefined, fake)("hi"), null);
  const speak = createLocalTts(() => "http://tts:8788", fake);
  assert.equal(await speak("hi"), null);
  up = true;
  assert.deepEqual(await speak("hi"), WAV); // the miss was not cached
  const failing = (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch;
  assert.equal(await createLocalTts(() => "http://tts:8788", failing)("hi"), null);
});

test("ttsFromEnv: OVERHEAR_TTS=local uses the sidecar, anything else ElevenLabs", async () => {
  const urls: string[] = [];
  const fake = (async (url: string) => { urls.push(url); return new Response(new Uint8Array([1]), { status: 200 }); }) as unknown as typeof fetch;
  await ttsFromEnv({ OVERHEAR_TTS: "local", OVERHEAR_TTS_URL: "http://tts:8788", ELEVENLABS_API_KEY: "k" }, fake)("a");
  await ttsFromEnv({ ELEVENLABS_API_KEY: "k" }, fake)("a");
  assert.equal(await ttsFromEnv({ OVERHEAR_TTS: "local", ELEVENLABS_API_KEY: "k" }, fake)("a"), null);
  assert.match(urls[0], /^http:\/\/tts:8788\/speak$/);
  assert.match(urls[1], /elevenlabs\.io/);
  assert.equal(urls.length, 2);
});
