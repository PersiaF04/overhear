// Sign-in end to end: create an account by the emailed link, sign in with the password, add a passkey (Chrome's virtual
// authenticator) and sign in with it alone. Emails come from the server log (OVERHEAR_MAIL_CONSOLE=1, e2e/server.ts).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const base = () => process.env.E2E_BASE_URL!;
const EMAIL = `ana.${Date.now()}@example.com`, PASSWORD = `tulip river ${Date.now()} window`;

/** The newest sign-in link printed for this address. */
async function linkFor(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const log = readFileSync(process.env.E2E_SERVER_LOG!, "utf8");
    const at = log.lastIndexOf(`mail to ${email}`);
    const m = at >= 0 ? /(http\S+\/account\/password\?token=\S+)/.exec(log.slice(at)) : null;
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no email for ${email}`);
}
const form = (page: Page) => page.getByRole("form", { name: "Sign in with email" });
const menu = (page: Page) => page.getByRole("button", { name: "Sign in", exact: true }).first();
async function signOut(page: Page) {
  const out = page.getByRole("button", { name: "Sign out" });
  if (!(await out.isVisible())) await page.getByRole("button", { name: "Ana" }).click();
  await out.click();
  await expect(menu(page)).toBeVisible();
}

test("sign up by email link, sign in with the password, then with a passkey", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for sign-in");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  await page.goto(base() + "/");
  await menu(page).click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await form(page).getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByRole("status")).toContainText(EMAIL);

  await page.goto(await linkFor(EMAIL));
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page).toHaveURL(/\/account\/password$/);
  await page.getByLabel("Your name").fill("Ana");
  await page.getByLabel("Password", { exact: true }).fill("too short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: "Ana" })).toBeVisible();

  await page.getByRole("button", { name: "Ana" }).click();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("Passkey added")).toBeVisible();
  await signOut(page);

  await menu(page).click();
  await form(page).getByLabel("Email").fill(EMAIL);
  await form(page).getByLabel("Password").fill("not the password at all");
  await form(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("don't match");
  await form(page).getByLabel("Password").fill(PASSWORD);
  await form(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ana" })).toBeVisible();
  await signOut(page);

  await menu(page).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("button", { name: "Ana" })).toBeVisible();
});
