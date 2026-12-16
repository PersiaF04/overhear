// Lean mode (#227, docs/lean-mode.md): a cheap word check that decides whether new talk is worth a drawing run.
// Add words here; each matches as a whole word, any case, with an optional plural "s".

const WORDS: Record<string, string[]> = {
  sketcher: ["screen", "page", "button", "login", "log in", "sign up", "signup", "dashboard", "list", "form", "mobile",
    "tab", "card", "onboarding", "ui", "mockup", "wireframe", "layout", "sidebar", "header", "footer", "menu", "modal",
    "input", "field", "checkbox", "dropdown", "search bar", "navbar", "homepage", "landing page", "profile", "settings"],
  architect: ["api", "backend", "database", "db", "queue", "service", "microservice", "server", "endpoint", "flow",
    "step", "webhook", "auth", "cache", "pipeline", "schema", "storage", "worker", "cron", "architecture", "diagram",
    "then", "after"],
};

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
const PATTERNS = new Map(Object.entries(WORDS).map(([id, ws]) => [id, new RegExp(`\\b(?:${ws.map(escape).join("|")})s?\\b`, "i")]));

/** True when any line has a word for this agent. Agents without a word list (Scribe) are never gated. */
export function drawable(agentId: string, lines: string[]): boolean {
  const re = PATTERNS.get(agentId);
  return !re || lines.some((l) => re.test(l));
}
