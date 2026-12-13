// Test-only model (OVERHEAR_MODEL=fake): fixed answers so end-to-end tests never call Claude.
import type { RunModel } from "../ports.ts";

/** The page every fake build returns: small, complete and phone-ready. */
export const FAKE_PAGE = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">' +
  "<title>Fake app</title></head><body><h1>Hello from the fake model</h1></body></html>";

/** Builds (system prompt asks for index.html) get FAKE_PAGE; agent turns get a valid "nothing to add". */
export const runFake: RunModel = async ({ system, onText, signal }) => {
  if (signal?.aborted) throw new Error("aborted");
  if (!/index\.html/.test(system)) return '{"none":true}';
  onText?.(FAKE_PAGE);
  return FAKE_PAGE;
};
