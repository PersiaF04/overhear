// Lean Sketcher templates (#230): common screens as component trees, drawn with no model call when the talk clearly asks for one.
import type { RoomState, Utterance } from "../../src/shared/contract.ts";
import { type AgentOutput, agentById, drawingHead } from "./agents.ts";
import { type Component, type Screen, wireframe } from "./wireframe.ts";

/**
 * A common screen. A line asks for it with one of its names followed by screen, page, view or form ("login page"),
 * or with one of its phrases ("sign in with"); a name alone ("login") is often backend talk, so it is not enough.
 * New lines that mention a screen's parts (buttons, fields, tabs...) ask for more than a template, so they never match.
 * blurb finishes the card's "From template: ..." summary; screen gets what was said, for details such as sign-in providers.
 */
export interface Template { title: string; blurb: string; names: string[]; phrases: string[]; screen: (said: string) => Screen }

const PROVIDERS = ["Google", "Apple", "GitHub", "Facebook", "Microsoft"];
const mobile = (...components: Component[]): Screen => ({ device: "mobile", components });

export const TEMPLATES: Template[] = [
  { title: "Sign in", blurb: "a standard sign-in screen", names: ["login", "log in", "sign in", "sign-in", "signin"], phrases: ["sign in with", "log in with", "login with"],
    screen: (said) => mobile({ type: "header", label: "Sign in" }, { type: "input", label: "Email" }, { type: "input", label: "Password" }, { type: "button", label: "Sign in" },
      ...PROVIDERS.filter((p) => new RegExp(`\\b${p}\\b`, "i").test(said)).map((p): Component => ({ type: "button", label: `Continue with ${p}` })),
      { type: "text", label: "Forgot password? Create an account" }) },
  { title: "Onboarding", blurb: "a standard onboarding step", names: ["onboarding", "welcome", "intro"], phrases: ["onboarding flow", "onboarding steps", "welcome tour"],
    screen: () => mobile({ type: "image", label: "Illustration" }, { type: "text", label: "Welcome! What the app does, in one line." },
      { type: "tabs", items: ["Step 1", "Step 2", "Step 3"] }, { type: "button", label: "Get started" }, { type: "text", label: "Skip" }) },
  { title: "Feed", blurb: "a standard feed of items", names: ["feed", "list", "timeline"], phrases: ["news feed", "activity feed", "home feed"],
    screen: () => mobile({ type: "header", label: "Feed" }, { type: "search", label: "Search" }, { type: "list", items: ["Post 1", "Post 2", "Post 3", "Post 4"] },
      { type: "bottomNav", items: ["Home", "Search", "Profile"] }) },
  { title: "Details", blurb: "a standard detail screen", names: ["detail", "details", "product", "item"], phrases: [],
    screen: () => mobile({ type: "header", label: "Details" }, { type: "image", label: "Photo" }, { type: "text", label: "Title and a short description" },
      { type: "card", label: "About", items: ["Price", "Rating", "Availability"] }, { type: "button", label: "Main action" }) },
  { title: "Dashboard", blurb: "a standard dashboard", names: ["dashboard", "admin", "analytics", "overview"], phrases: ["admin panel"],
    screen: () => ({ device: "desktop", components: [{ type: "header", label: "Dashboard" }, { type: "nav", items: ["Overview", "Reports", "Users", "Settings"] },
      { type: "chart", label: "Activity this week" }, { type: "list", label: "Recent activity", items: ["Event 1", "Event 2", "Event 3"] }] }) },
  { title: "Settings", blurb: "a standard settings screen", names: ["settings", "preferences", "account"], phrases: ["account settings"],
    screen: () => mobile({ type: "header", label: "Settings" }, { type: "list", label: "Account", items: ["Profile", "Email", "Password"] },
      { type: "list", label: "Preferences", items: ["Notifications", "Dark mode", "Language"] }, { type: "button", label: "Sign out" }) },
  { title: "Checkout", blurb: "a standard checkout screen", names: ["checkout", "check out", "payment", "cart", "basket"], phrases: ["shopping cart"],
    screen: () => mobile({ type: "header", label: "Checkout" }, { type: "card", label: "Order summary", items: ["Items", "Shipping", "Total"] },
      { type: "input", label: "Card number" }, { type: "input", label: "Expiry and CVC" }, { type: "button", label: "Pay now" }) },
];

const alt = (ws: string[]) => ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|");
/** asks: a line that asks for the screen; names: a drawing title that already is the screen. */
const PATTERNS = new Map(TEMPLATES.map((t) => [t, {
  asks: new RegExp(`\\b(?:(?:${alt(t.names)})[\\s-]*(?:screen|page|view|form)s?${t.phrases.length ? `|${alt(t.phrases)}` : ""})\\b`, "i"),
  names: new RegExp(`\\b(?:${alt(t.names)})s?\\b`, "i"),
}]));

/** Talk about a screen's parts ("the login screen has two buttons") goes beyond a template, so it goes to the model. */
const DETAIL = new RegExp(`\\b(?:${alt(["button", "field", "input", "tab", "card", "chart", "graph", "image", "photo", "icon", "menu", "sidebar",
  "header", "footer", "modal", "checkbox", "dropdown", "toggle", "slider", "map", "video", "carousel"])})s?\\b`, "i");

/** The one template these lines ask for, with the lines that ask; none, more than one, or any detail talk is unclear: undefined. */
export function matchTemplate(lines: Utterance[]): { template: Template; lines: Utterance[] } | undefined {
  if (lines.some((u) => DETAIL.test(u.text))) return undefined;
  const hits = TEMPLATES.map((template) => ({ template, lines: lines.filter((u) => PATTERNS.get(template)!.asks.test(u.text)) })).filter((h) => h.lines.length);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * The Sketcher's drawing of the template the new lines ask for, or null to ask the model: no clear match, or the
 * Sketcher already has a drawing or a pending card of that screen (changing it is a revision, which needs the model).
 */
export function fromTemplate(room: RoomState, lines: Utterance[]): AgentOutput | null {
  const hit = matchTemplate(lines);
  if (!hit) return null;
  const titles = [...(room.drawings ?? []), ...room.proposals.filter((p) => p.status === "pending")].filter((d) => d.agentId === "sketcher").map((d) => d.title);
  if (titles.some((t) => PATTERNS.get(hit.template)!.names.test(t))) return null;
  const said = hit.lines.map((u) => u.text).join("\n");
  const head = { summary: `From template: ${hit.template.blurb}.`, basedOn: hit.lines.map((u) => u.id) };
  return { type: "drawing", drawing: drawingHead(agentById("sketcher"), head, hit.template.title, wireframe(hit.template.screen(said))) };
}
