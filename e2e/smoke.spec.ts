// Smoke: start a room, type a line, build with the fake model, open the app, and a guest sees the same room.
import { expect, test, type Page } from "@playwright/test";

const base = () => process.env.E2E_BASE_URL!;
const LINE = "A board where the team votes on lunch spots";

/** Clicks "Agree and join" once it appears, then waits until the consent screen has gone. */
async function agree(page: Page) {
  const button = page.getByRole("button", { name: "Agree and join" });
  await button.click();
  await expect(button).toBeHidden();
}

/** Phones show one panel at a time: switch to the tab that holds the build controls. */
async function showBuild(page: Page) {
  const tab = page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: /^Approve/ });
  if (await tab.isVisible()) await tab.click();
}

test("host builds an app from a typed line; a guest joins and sees the transcript", async ({ page, browser }, info) => {
  await page.goto(base() + "/");
  await page.getByLabel("Your name").fill("Host");
  await page.getByRole("button", { name: "Start a room" }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{5}$/);
  const roomId = page.url().split("/r/")[1];

  // Headless Chromium may or may not offer speech: the typing box is either open already or behind "Type instead".
  const typeBox = page.getByPlaceholder("Type a line, press Enter");
  const typeInstead = page.getByRole("button", { name: "Type instead" });
  // Every new joiner gets the #119 consent step. Wait for it explicitly: until the room's first snapshot names
  // this participant, the room (and "Type instead") renders briefly and is then replaced by the consent screen.
  await agree(page);
  await expect(typeBox.or(typeInstead).first()).toBeVisible();
  if (await typeInstead.isVisible()) await typeInstead.click();
  await typeBox.fill(LINE);
  await typeBox.press("Enter");
  await expect(page.getByText(LINE)).toBeVisible();

  await showBuild(page);
  await page.getByRole("button", { name: "Build it" }).click();
  // Status goes live: the build panel says so and "Open the app" appears.
  await expect(page.getByText("Live", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Open the app" }).click();
  await expect(page.frameLocator('iframe[title="Your app"]').getByRole("heading", { name: "Hello from the fake model" })).toBeVisible();

  // A guest on a second device, same viewport as this project.
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  const guestCtx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  try {
    const guest = await guestCtx.newPage();
    await guest.goto(`${base()}/r/${roomId}`);
    await guest.getByPlaceholder("Your name").fill("Guest");
    await guest.getByRole("button", { name: "Join" }).click();
    await agree(guest);
    await expect(guest.getByText(LINE)).toBeVisible();
  } finally {
    await guestCtx.close();
  }
});
