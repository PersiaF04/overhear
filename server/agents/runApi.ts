// The hosted RunModel (#118): one streamed Anthropic Messages API call per turn, no claude CLI needed.
import Anthropic from "@anthropic-ai/sdk";
import type { RunModel } from "../ports.ts";
import { runClaude } from "./runClaude.ts";
import { runFake } from "./fakeModel.ts";

type Params = Parameters<Anthropic["beta"]["messages"]["stream"]>[0];
/** The slice of the SDK's MessageStream this runner uses, so tests can pass a fake. */
export interface ModelStream extends AsyncIterable<Anthropic.Beta.Messages.BetaRawMessageStreamEvent> {
  finalMessage(): Promise<Pick<Anthropic.Beta.Messages.BetaMessage, "content" | "stop_reason">>;
}
export type OpenStream = (apiKey: string, params: Params, signal: AbortSignal) => ModelStream;

const sdkStream: OpenStream = (apiKey, params, signal) =>
  new Anthropic({ apiKey }).beta.messages.stream(params, { signal });

export const DEFAULT_MODEL = "claude-opus-5-5";
/** Listening-agent turns run on a 25 s clock, so they default to the faster Sonnet (the CLI path uses sonnet too). */
export const DEFAULT_AGENT_MODEL = "claude-sonnet-5-5";
/** Full-page HTML builds are long; streaming keeps a large ceiling safe from HTTP timeouts. */
export const MAX_TOKENS = 64000;
// Models that take server-side refusal fallbacks; a custom model id outside this list runs without them.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"]);
// Models that take every effort level, so the default can be sent. Any other model gets effort only when the
// operator sets OVERHEAR_MODEL_EFFORT (Haiku 4.5, for one, rejects it).
const EFFORT_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-sonnet-5-5",
  "claude-sonnet-5", "claude-haiku-5-5", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export function requestParams(system: string, prompt: string, env: NodeJS.ProcessEnv, purpose?: "agent" | "build"): Params {
  const model = (purpose === "agent" ? env.OVERHEAR_AGENT_MODEL_ID || DEFAULT_AGENT_MODEL : env.OVERHEAR_MODEL_ID || DEFAULT_MODEL);
  const set = env.OVERHEAR_MODEL_EFFORT ?? "";
  const effort = EFFORTS.has(set) ? set as Effort : EFFORT_MODELS.has(model) ? "medium" : undefined;
  return {
    model, max_tokens: MAX_TOKENS, system, messages: [{ role: "user", content: prompt }],
    ...(effort ? { output_config: { effort } } : {}),
    ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

/** Plain words for the room; never includes the key. */
export function explain(e: unknown): Error {
  if (e instanceof Anthropic.AuthenticationError) return new Error("The Anthropic key was refused");
  if (e instanceof Anthropic.PermissionDeniedError) return new Error("The Anthropic key isn't allowed to use this model");
  if (e instanceof Anthropic.RateLimitError) return new Error("Anthropic is rate limiting this key; try again shortly");
  if (e instanceof Anthropic.APIConnectionError) return new Error("Couldn't reach the Anthropic API");
  if (e instanceof Anthropic.APIError) return new Error(`The Anthropic API failed (${e.status ?? "no status"})`);
  return e instanceof Error ? e : new Error(String(e));
}

export function createRunApi(env: NodeJS.ProcessEnv = process.env, open: OpenStream = sdkStream): RunModel {
  return async ({ system, prompt, timeoutMs, onText, signal, apiKey, purpose }) => {
    if (signal?.aborted) throw new Error("aborted");
    const key = apiKey || env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("No Anthropic key: set ANTHROPIC_API_KEY or connect one in the room");
    const ac = new AbortController();
    let why: "aborted" | "timeout" | undefined;
    const stop = (w: "aborted" | "timeout") => { why ??= w; ac.abort(); };
    const onAbort = () => stop("aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop("timeout"), timeoutMs);
    try {
      const stream = open(key, requestParams(system, prompt, env, purpose), ac.signal);
      let soFar = "";
      for await (const ev of stream) {
        if (why) break;
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") { soFar += ev.delta.text; onText?.(soFar); }
      }
      if (why) throw new Error(why);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === "refusal") throw new Error("The model declined this request");
      // A cut-off page must not be published as a live app.
      if (msg.stop_reason === "max_tokens" || msg.stop_reason === "model_context_window_exceeded") {
        throw new Error("The model hit its length limit before finishing; nothing was published");
      }
      return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    } catch (e) {
      if (why === "aborted") throw new Error("aborted");
      if (why === "timeout") throw new Error(`the model timed out after ${timeoutMs} ms`);
      throw explain(e);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  };
}

/** OVERHEAR_MODEL=api runs on the Anthropic API (hosted); =fake is for end-to-end tests; anything else keeps the local claude CLI. */
export function pickRunModel(env: NodeJS.ProcessEnv = process.env): RunModel {
  if (env.OVERHEAR_MODEL === "fake") return runFake;
  return env.OVERHEAR_MODEL === "api" ? createRunApi(env) : runClaude;
}
