import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { createRunApi, pickRunModel, requestParams, DEFAULT_MODEL, DEFAULT_AGENT_MODEL, LEAN_AGENT_MODEL, LEAN_EDIT_MODEL, type OpenStream } from "./runApi.ts";
import { claudeArgs, cliModel, runClaude } from "./runClaude.ts";
import type { ModelUsage } from "../ports.ts";

const delta = (text: string) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });

/** A fake stream that yields `events` (waiting `gapMs` between them) and records what it was opened with. */
function fake(events: object[], opts: { gapMs?: number; stop?: string; fail?: unknown; usage?: object } = {}) {
  const seen: { key?: string; params?: Parameters<OpenStream>[1]; signal?: AbortSignal } = {};
  const open: OpenStream = (key, params, signal) => {
    Object.assign(seen, { key, params, signal });
    return {
      async *[Symbol.asyncIterator]() {
        if (opts.fail) throw opts.fail;
        for (const ev of events) {
          if (opts.gapMs) await new Promise((r) => setTimeout(r, opts.gapMs));
          if (signal.aborted) throw new Anthropic.APIUserAbortError();
          yield ev as never;
        }
      },
      finalMessage: async () => ({
        content: events.map((e) => ({ type: "text", text: (e as ReturnType<typeof delta>).delta.text })),
        stop_reason: opts.stop ?? "end_turn", usage: opts.usage,
      }) as never,
    };
  };
  return { open, seen };
}

const input = { system: "sys", prompt: "hi", timeoutMs: 1000 };

test("streams text deltas to onText and returns the final text", async () => {
  const { open, seen } = fake([delta("<h1>"), delta("hi</h1>")]);
  const calls: string[] = [];
  const out = await createRunApi({ ANTHROPIC_API_KEY: "server" }, open)({ ...input, onText: (s) => calls.push(s) });
  assert.equal(out, "<h1>hi</h1>");
  assert.deepEqual(calls, ["<h1>", "<h1>hi</h1>"]);
  assert.equal(seen.key, "server");
  assert.equal(seen.params?.model, DEFAULT_MODEL);
  assert.equal(seen.params?.system, "sys");
});

test("a room key is preferred over the server key", async () => {
  const { open, seen } = fake([delta("ok")]);
  await createRunApi({ ANTHROPIC_API_KEY: "server" }, open)({ ...input, apiKey: "room" });
  assert.equal(seen.key, "room");
});

test("no key at all fails in plain words", async () => {
  await assert.rejects(createRunApi({}, fake([]).open)(input), /No Anthropic key/);
});

test("aborting rejects with 'aborted' and stops the request", async () => {
  const { open, seen } = fake([delta("a"), delta("b"), delta("c")], { gapMs: 30 });
  const ac = new AbortController();
  const p = createRunApi({ ANTHROPIC_API_KEY: "k" }, open)({ ...input, signal: ac.signal, onText: () => ac.abort() });
  await assert.rejects(p, { message: "aborted" });
  assert.equal(seen.signal?.aborted, true);
});

test("an already-aborted signal rejects before any request", async () => {
  const { open, seen } = fake([delta("a")]);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(createRunApi({ ANTHROPIC_API_KEY: "k" }, open)({ ...input, signal: ac.signal }), { message: "aborted" });
  assert.equal(seen.key, undefined);
});

test("times out after timeoutMs", async () => {
  const { open } = fake([delta("a"), delta("b")], { gapMs: 60 });
  await assert.rejects(createRunApi({ ANTHROPIC_API_KEY: "k" }, open)({ ...input, timeoutMs: 20 }), /timed out after 20 ms/);
});

test("API errors become plain words and never carry the key", async () => {
  const cases: Array<[unknown, RegExp]> = [
    [Anthropic.APIError.generate(401, undefined, "invalid x-api-key secret-key", new Headers()), /^The Anthropic key was refused$/],
    [Anthropic.APIError.generate(429, undefined, "slow down", new Headers()), /rate limiting/],
    [Anthropic.APIError.generate(500, undefined, "boom", new Headers()), /failed \(500\)/],
  ];
  for (const [fail, msg] of cases) {
    const p = createRunApi({ ANTHROPIC_API_KEY: "secret-key" }, fake([], { fail }).open)(input);
    await assert.rejects(p, (e: Error) => msg.test(e.message) && !e.message.includes("secret-key"));
  }
});

test("a refusal is reported, not returned as text", async () => {
  const { open } = fake([delta("x")], { stop: "refusal" });
  await assert.rejects(createRunApi({ ANTHROPIC_API_KEY: "k" }, open)(input), /declined/);
});

for (const stop of ["max_tokens", "model_context_window_exceeded"]) {
  test(`a page cut off by ${stop} fails instead of returning partial HTML`, async () => {
    const { open } = fake([delta("<html><script>let x =")], { stop });
    await assert.rejects(createRunApi({ ANTHROPIC_API_KEY: "k" }, open)(input), /length limit/);
  });
}

test("effort: the default goes only to models that take it; an operator's setting always goes", () => {
  assert.equal(requestParams("s", "p", {}).output_config?.effort, "medium");
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-haiku-4-5" }).output_config, undefined);
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-haiku-4-5" }).fallbacks, undefined);
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-opus-4-6", OVERHEAR_MODEL_EFFORT: "high" }).output_config?.effort, "high");
});

test("agent turns use the faster agent model; builds use OVERHEAR_MODEL_ID", async () => {
  assert.equal(requestParams("s", "p", {}, "agent").model, DEFAULT_AGENT_MODEL);
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "x" }, "agent").model, DEFAULT_AGENT_MODEL);
  assert.equal(requestParams("s", "p", { OVERHEAR_AGENT_MODEL_ID: "claude-haiku-5-5" }, "agent").model, "claude-haiku-5-5");
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-sonnet-5" }, "build").model, "claude-sonnet-5");
  const { open, seen } = fake([delta("ok")]);
  await createRunApi({ ANTHROPIC_API_KEY: "k" }, open)({ ...input, purpose: "agent" });
  assert.equal(seen.params?.model, DEFAULT_AGENT_MODEL);
});

test("request: model and effort from env, refusal fallbacks only on models that take them", () => {
  const p = requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-sonnet-5-5", OVERHEAR_MODEL_EFFORT: "low" });
  assert.equal(p.model, "claude-sonnet-5-5");
  assert.equal(p.output_config?.effort, "low");
  assert.equal(p.fallbacks, "default");
  const other = requestParams("s", "p", { OVERHEAR_MODEL_ID: "claude-haiku-5-5", OVERHEAR_MODEL_EFFORT: "bogus" });
  assert.equal(other.fallbacks, undefined);
  assert.equal(other.output_config?.effort, "medium");
});

test("OVERHEAR_MODEL picks the provider; the CLI stays the default", () => {
  assert.equal(pickRunModel({}), runClaude);
  assert.equal(pickRunModel({ OVERHEAR_MODEL: "cli" }), runClaude);
  assert.notEqual(pickRunModel({ OVERHEAR_MODEL: "api" }), runClaude);
});

test("lean: agents run on Haiku (or OVERHEAR_LEAN_AGENT_MODEL_ID), edits on Sonnet, first builds unchanged", () => {
  assert.equal(requestParams("s", "p", {}, "agent", "lean").model, LEAN_AGENT_MODEL);
  assert.equal(requestParams("s", "p", { OVERHEAR_AGENT_MODEL_ID: "x" }, "agent", "lean").model, LEAN_AGENT_MODEL);
  assert.equal(requestParams("s", "p", { OVERHEAR_LEAN_AGENT_MODEL_ID: "claude-haiku-4-5" }, "agent", "lean").model, "claude-haiku-4-5");
  assert.equal(requestParams("s", "p", { OVERHEAR_MODEL_ID: "x" }, "edit", "lean").model, LEAN_EDIT_MODEL);
  assert.equal(requestParams("s", "p", {}, undefined, "lean").model, DEFAULT_MODEL);
  const haiku = requestParams("s", "p", {}, "agent", "lean");
  assert.equal(haiku.output_config?.effort, "medium");
  assert.equal(haiku.fallbacks, undefined, "Haiku has no server-side fallback");
});

test("full mode is unchanged: edits are builds, agents keep their model, nothing is cached", () => {
  for (const engine of ["ai", undefined] as const) {
    assert.equal(requestParams("s", "p", {}, "edit", engine).model, DEFAULT_MODEL);
    assert.equal(requestParams("s", "p", {}, "agent", engine).model, DEFAULT_AGENT_MODEL);
    assert.equal(requestParams("s", "p", {}, "agent", engine).system, "s");
  }
  assert.equal(requestParams("s", "p", {}, "edit", "lean").system, "s", "only lean agent turns are cached");
});

test("lean agent calls cache the system prompt and report usage with cache tokens", async () => {
  const usage = { input_tokens: 40, output_tokens: 9, cache_read_input_tokens: 1800, cache_creation_input_tokens: 0 };
  const { open, seen } = fake([delta("{}")], { usage });
  const got: ModelUsage[] = [];
  await createRunApi({ ANTHROPIC_API_KEY: "k" }, open)({ ...input, purpose: "agent", engine: "lean", onUsage: (u) => got.push(u) });
  assert.deepEqual(seen.params?.system, [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(got, [{ model: LEAN_AGENT_MODEL, inputTokens: 40, outputTokens: 9, cacheReadTokens: 1800, cacheWriteTokens: 0 }]);
});

test("the CLI path runs lean agent turns on haiku and everything else on sonnet", () => {
  assert.equal(cliModel({ engine: "lean", purpose: "agent" }), "haiku");
  for (const c of [{ engine: "ai", purpose: "agent" }, { engine: "lean", purpose: "edit" }, {}] as const) assert.equal(cliModel(c), "sonnet");
  const args = claudeArgs("S", false, "haiku");
  assert.equal(args[args.indexOf("--model") + 1], "haiku");
});
