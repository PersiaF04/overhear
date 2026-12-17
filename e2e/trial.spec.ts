// Free trial (#236): a guest's trial room uses up its listening time, the room says "Sign in to keep going", and
// signing in from that line links the guest to the account, which raises the room's caps, so the line goes away.
// Its own server, with the trial limits on and one minute of listening. About 75 s: the clock ticks every 15 s.
import { expect, request, test } from "@playwright/test";
import { launch, mailLink } from "./server.ts";

let srv: Awaited<ReturnType<typeof launch>>;
test.beforeAll(async () => { srv = await launch({ OVERHEAR_TRIAL_LIMITS: "on", OVERHEAR_TRIAL_LISTEN_MINUTES: "1" }); });
test.afterAll(() => srv?.stop());

const EMAIL = `bo.${Date.now()}@example.com`, PASSWORD = `maple harbour ${Date.now()} lantern`;
type Identity = { participantId: string; key: string };

test("trial: out of listening time, sign in from the line, and the room carries on", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for the trial");
  test.setTimeout(150_000);

  // The account is made elsewhere (its own cookies), so this browser starts as a guest.
  const other = await request.newContext();
  await other.post(`${srv.base}/api/auth/email`, { data: { email: EMAIL, returnTo: "/" } });
  const token = new URL(await mailLink(srv.log, EMAIL)).searchParams.get("token");
  expect((await other.post(`${srv.base}/api/auth/password`, { data: { token, password: PASSWORD, name: "Bo" } })).ok()).toBe(true);
  await other.dispose();

  await page.goto(srv.base + "/");
  await page.getByLabel("Your name").fill("Guest");
  await page.getByRole("button", { name: "Start a room" }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{5}$/);
  const roomId = page.url().split("/r/")[1];
  const agree = page.getByRole("button", { name: "Agree and join" });
  await agree.click();
  await expect(agree).toBeHidden();

  // Listen through the API (headless Chromium has no microphone): the server counts listening time either way.
  const mine = () => page.evaluate((id) => JSON.parse(localStorage.getItem(`overhear:${id}`)!) as Identity, roomId);
  const listen = async (who: Identity, on: boolean) => (await page.request.post(`${srv.base}/api/rooms/${roomId}/listening`,
    { headers: { "x-overhear-key": who.key }, data: { participantId: who.participantId, listening: on } })).status();
  const guest = await mine();
  expect(await listen(guest, true)).toBe(204);

  const line = page.getByRole("status").filter({ hasText: "Free trial limit reached" });
  await expect(line).toContainText("Sign in to keep going", { timeout: 100_000 });
  expect(await listen(guest, true)).toBe(429);

  await line.getByRole("button", { name: "Sign in" }).click();
  const form = page.getByRole("form", { name: "Sign in with email" });
  await form.getByLabel("Email").fill(EMAIL);
  await form.getByLabel("Password").fill(PASSWORD);
  await form.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Bo" })).toBeVisible();

  // Linked: the caps doubled, the line went away, and this browser acts with the account's key now.
  await expect(line).toBeHidden();
  const room = await (await page.request.get(`${srv.base}/api/rooms/${roomId}`)).json() as
    { usage: { trial: { listenSeconds: number } }; participants: { id: string; userId?: string }[] };
  expect(room.usage.trial.listenSeconds).toBe(120);
  expect(room.participants.find((p) => p.id === guest.participantId)?.userId).toBeTruthy();
  const linked = await mine();
  expect(linked.key).not.toBe(guest.key);
  expect(await listen(guest, true)).toBe(403);
  expect(await listen(linked, true)).toBe(204);
});
