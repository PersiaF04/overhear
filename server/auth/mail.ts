// Sign-in emails (docs/accounts-signin.md): Resend's HTTP API, or the server log for local work. fetch only.
export interface Mail { to: string; subject: string; text: string; html: string }
export type Mailer = (m: Mail) => Promise<void>;
export type PostFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** OVERHEAR_RESEND_API_KEY + OVERHEAR_MAIL_FROM: real email. OVERHEAR_MAIL_CONSOLE=1: print it to the log (local work only:
 *  anyone who reads the log could use the link). Neither: undefined, and email sign-in stays off. */
export function mailerFromEnv(env: Record<string, string | undefined>, http: PostFetch = fetch as unknown as PostFetch, log: (l: string) => void = console.log): Mailer | undefined {
  const key = env.OVERHEAR_RESEND_API_KEY, from = env.OVERHEAR_MAIL_FROM;
  if (key) {
    if (!from) { console.warn("auth: email sign-in is off: set OVERHEAR_MAIL_FROM, e.g. Overhear <signin@your-domain>"); return undefined; }
    return async (m) => {
      const res = await http("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      });
      if (!res.ok) throw new Error(`Resend refused the email (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`);
    };
  }
  if (env.OVERHEAR_MAIL_CONSOLE === "1") return async (m) => log(`mail to ${m.to}: ${m.subject}\n${m.text}`);
  return undefined;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The one email: a link that creates the account or sets a new password. existing = there is already an account. */
export function linkMail(to: string, link: string, existing: boolean): Mail {
  const subject = existing ? "Your Overhear sign-in link" : "Finish creating your Overhear account";
  const lead = existing ? "Use this link to choose a new password for your Overhear account." : "Use this link to create your Overhear account.";
  const tail = "It works once, for 30 minutes. If you didn't ask for it, ignore this email: nothing changes.";
  return {
    to, subject,
    text: `${lead}\n\n${link}\n\n${tail}\n`,
    html: `<p>${lead}</p><p><a href="${esc(link)}">${existing ? "Choose a new password" : "Create your account"}</a></p><p style="color:#666">${tail}</p>`,
  };
}
