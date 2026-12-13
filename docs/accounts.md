# Bring your own accounts (#52)

The host connects the team's own accounts, so a room builds, deploys and saves with them instead of the
server owner's. Nothing is required: with nothing connected, the server's own accounts are used if it has them
(`AccountsState.serverDefaults`), and otherwise apps are hosted at `/apps/<room>/` as before.

## What can be connected

| Kind | What the host pastes | Used for | Checked with |
|---|---|---|---|
| `vercel` | a Vercel token (vercel.com/account/tokens) | Build & deploy publishes to *their* Vercel | `GET api.vercel.com/v2/user` → username |
| `github` | a GitHub token with `repo` scope (github.com/settings/tokens) | Save to GitHub creates the repo in *their* account | `GET api.github.com/user` → login |
| `anthropic` | an Anthropic API key (console.anthropic.com) | the builder (and change requests) run on *their* key | `GET api.anthropic.com/v1/models` → "API key" |
| app keys | any key the built app needs, e.g. `OPENAI_API_KEY`, plus the one site it is for | One shot apps call that service | name and host format only |

## Rules

- **Write-only.** A token is sent once, to `POST /accounts` or `/appkeys`, and never comes back: `RoomState.accounts`
  only carries who it belongs to (`who`) and when. Not in SSE, logs, errors, briefs, prompts or built HTML.
- **Host only**, and only with the host's join key (#54).
- **Per room, in memory.** Disconnecting or the room ending (server restart) drops it.
- **App keys never reach the page.** A built app calls `await secrets.fetch("OPENAI_API_KEY", url, init)`; the
  server sends the request only if `url` is `https://<that key's host>/...`, adds the key (`Authorization: Bearer`,
  or the named header), and returns the response. Any other host is refused. Calls are rate-limited per room.

## UI (Devin)

A host-only **Accounts** entry: a short list, one row per service with its state ("Not connected · using the server's
account", "Connected as persia3", "Not connected · needed to save to GitHub"), a Connect button that opens a small
form with a plain-words "where do I get this?" link, and Disconnect. App keys: a list of name + site, with Add.
Build & deploy and Save to GitHub show why they can't run when neither the room nor the server has the account
(this also closes #53: hide Save to GitHub when `!accounts.github && !serverDefaults.github`).
