import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomState, Utterance } from "../../src/shared/contract.ts";
import { fromTemplate, matchTemplate, TEMPLATES } from "./templates.ts";
import { screenFromElements, wireframe } from "./wireframe.ts";

const lines = (...texts: string[]): Utterance[] => texts.map((text, i) => ({ id: `u${i + 1}`, speakerId: "p", speakerName: "Ana", text, at: 0, directive: false, ignored: false }));
const asked = (...texts: string[]) => matchTemplate(lines(...texts))?.template.title;
const room = (extra: Partial<RoomState> = {}) => ({ proposals: [], drawings: [], ...extra }) as unknown as RoomState;

test("#230 each template is asked for in several phrasings", () => {
  const cases: Record<string, string[]> = {
    "Sign in": ["We need a login screen", "sign in with email", "a sign-in page", "Log in with Google", "the LOGIN form"],
    Onboarding: ["an onboarding screen", "three onboarding steps", "the welcome screens"],
    Feed: ["a feed page", "a news feed of posts", "the list view"],
    Details: ["a product page", "then the detail screen", "item details view"],
    Dashboard: ["an admin dashboard page", "the analytics view", "an admin panel for staff"],
    Settings: ["a settings screen", "account settings", "the preferences page"],
    Checkout: ["a checkout page", "the payment screen", "a shopping cart"],
  };
  for (const [title, says] of Object.entries(cases)) for (const s of says) assert.equal(asked(s), title, s);
});

test("#230 unclear talk matches nothing, so it goes to the model", () => {
  for (const s of ["we need a login", "the login API calls the auth service", "checkout writes to the orders queue", "a signup screen", "lunch?", "the screen looks busy"]) {
    assert.equal(asked(s), undefined, s);
  }
  assert.equal(asked("the login screen has two buttons"), undefined, "details go beyond the template");
  assert.equal(asked("a settings page", "with a dark mode toggle"), undefined, "details in another line too");
  assert.equal(asked("a login screen, then the dashboard page"), undefined, "two screens in one line");
  assert.equal(asked("a login screen", "and a settings page"), undefined, "two screens across lines");
  assert.deepEqual(matchTemplate(lines("a login screen", "ok", "sign in with Apple"))?.lines.map((u) => u.id), ["u1", "u3"], "the lines that ask");
});

test("#230 every template fits its frame and its title is its own name", () => {
  for (const t of TEMPLATES) {
    const screen = t.screen("");
    assert.equal(screenFromElements(wireframe(screen)).components.length, screen.components.length, `${t.title}: nothing below the fold`);
    assert.equal(asked(`${t.title} screen`), t.title);
  }
});

test("#230 'We need a login screen with email and Google' becomes a Sign in drawing with a Google button", () => {
  const out = fromTemplate(room(), lines("hi", "We need a login screen with email and Google"));
  assert.ok(out?.type === "drawing");
  const { elements, ...head } = out.drawing;
  assert.deepEqual(head, { kind: "mockup", title: "Sign in", summary: "From template: a standard sign-in screen.", basedOn: ["u2"] });
  assert.deepEqual(screenFromElements(elements).components.filter((c) => c.type === "button").map((c) => c.label), ["Sign in", "Continue with Google"]);
  assert.equal(fromTemplate(room(), lines("hello there")), null);
});

test("#230 a screen the Sketcher already drew or proposed goes to the model as a revision", () => {
  const drawing = (agentId: string, title: string) => ({ id: "d1", title, kind: "mockup" as const, agentId, elementIds: [], version: 1, proposalId: "p", updatedAt: 0 });
  const said = lines("the login screen needs Apple too");
  assert.equal(fromTemplate(room({ drawings: [drawing("sketcher", "Login")] }), said), null);
  assert.equal(fromTemplate(room({ proposals: [{ agentId: "sketcher", title: "Sign in", status: "pending" }] } as Partial<RoomState>), said), null);
  assert.ok(fromTemplate(room({ drawings: [drawing("sketcher", "Dashboard"), drawing("architect", "Login flow")] }), said), "other screens and agents don't count");
  assert.ok(fromTemplate(room({ proposals: [{ agentId: "sketcher", title: "Sign in", status: "rejected" }] } as Partial<RoomState>), said), "only a pending card counts");
});
