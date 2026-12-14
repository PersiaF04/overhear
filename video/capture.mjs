// Capture the real app once, offline, for the HyperFrames edit.
// Usage: `npm run build`, start the offline demo server, then `node video/capture.mjs`.
// The server MUST run with the fake model or the "Build it" step waits forever:
//   OVERHEAR_AGENTS=off OVERHEAR_MODEL=fake OVERHEAR_PERSIST=0 node server/index.ts
// Override the target with FILM_BASE_URL (default http://127.0.0.1:8787).
import { chromium } from "@playwright/test";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.FILM_BASE_URL ?? "http://127.0.0.1:8787";
const out = fileURLToPath(new URL("./assets/", import.meta.url));
const raw = fileURLToPath(new URL("./capture-raw/", import.meta.url));
await mkdir(out, { recursive: true });
await rm(raw, { recursive: true, force: true });
await mkdir(raw, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  recordVideo: { dir: raw, size: { width: 1920, height: 1080 } },
});
const page = await context.newPage();
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(`${base}/`);
await page.getByLabel("Your name").fill("Persia");
await shot("01-landing");
await page.getByRole("button", { name: "Start a room" }).click();
await page.getByRole("button", { name: "Agree and join" }).click();
await page.getByText("Start listening and talk about your idea.").first().waitFor();
const roomId = page.url().split("/r/").at(-1);
await shot("02-room-empty");

const replayAt = Date.now();
const at = async (ms, fn) => { await wait(Math.max(0, replayAt + ms - Date.now())); return fn(); };
await page.evaluate(async (id) => {
  const res = await fetch(`/api/rooms/${id}/replay`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ script: "demo" }),
  });
  if (!res.ok) throw new Error(`replay failed: ${res.status}`);
}, roomId);

await at(8_000, () => shot("03-talk-starts"));
await at(36_500, () => shot("04-notes-appear"));
await page.getByText("Main editor screen", { exact: true }).waitFor({ timeout: 20_000 });
await shot("05-first-proposal");
await page.locator("article").filter({ hasText: "Main editor screen" }).getByRole("button", { name: "Approve" }).click();
await page.locator(".excalidraw").waitFor();
await wait(1_500);
await shot("06-canvas-v1");

await page.getByText("How it fits together", { exact: true }).waitFor({ timeout: 60_000 });
await shot("07-architecture-proposal");
await page.getByText("Editor screen, revised", { exact: true }).waitFor({ timeout: 30_000 });
await shot("08-revised-proposal");
await page.locator("article").filter({ hasText: "Editor screen, revised" }).getByRole("button", { name: "Approve" }).click();
await wait(1_500);
await shot("09-canvas-v2");

await at(128_500, () => shot("10-notes-final"));
await at(143_500, () => shot("11-replay-complete"));

await page.getByRole("button", { name: "Build it" }).click();
await page.getByText("Live", { exact: true }).first().waitFor({ timeout: 30_000 });
await shot("12-build-live");
await page.getByRole("button", { name: "Open the app" }).click();
await page.frameLocator('iframe[title="Your app"]').getByRole("heading").first().waitFor({ timeout: 10_000 });
await wait(1_000);
await shot("13-live-app");

await context.close();
const videos = [];
for (const f of (await readdir(raw)).filter((f) => f.endsWith(".webm"))) {
  videos.push({ f, size: (await stat(join(raw, f))).size });
}
videos.sort((a, b) => b.size - a.size);
if (videos[0]?.size) await rename(join(raw, videos[0].f), join(out, "overhear-room.webm"));
await writeFile(join(out, "manifest.json"), JSON.stringify({ base, roomId, capturedAt: new Date().toISOString() }, null, 2));
await browser.close();
console.log(`captured ${roomId} to ${out}`);
