import { test } from "node:test";
import assert from "node:assert/strict";
import { createTts, elevenKey } from "./tts.ts";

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
