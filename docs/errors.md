# Error tracking (#123)

No third-party account needed. The server records **failed builds and changes**, **listening-agent errors** and **uncaught crashes** (`server/ops/errors.ts`):

- one JSON line per error on stderr, e.g. `{"level":"error","at":"2026-12-13T10:00:00.000Z","source":"build","message":"claude exited 1: [details hidden]"}`, so any host's log viewer (Docker, Fly, Render, journald) can search it;
- the last 50 of each kind (server, build, agent, client) in memory, newest first, a back-to-back repeat counted rather than added, at `GET /api/health/errors` with the header `x-admin-token: $OVERHEAR_ADMIN_TOKEN`. Without `OVERHEAR_ADMIN_TOKEN` the route answers 404.

The browser reports its own crashes (`window` `error` and `unhandledrejection`, `src/lib/reportErrors.ts`) to `POST /api/client-errors`, recorded with source `client`: the message and the script's path and line only, at most 5 different reports per page load. The server takes bodies up to 2 KB, 10 reports a minute per address and 60 in all, and scrubs them like its own. Built apps run in a sandboxed frame and are not reported.

```sh
curl -H "x-admin-token: $OVERHEAR_ADMIN_TOKEN" https://your-host/api/health/errors
```

## What is never recorded

Only a one-line message (200 characters at most) and, for crashes, up to five code locations. Before it is kept, `scrub` hides model output (`claude error: …`), anything in quotes (often what someone said or typed), and anything that looks like a token, API key or password. Transcripts, prompts and room codes are never passed in. `server/ops/errors.test.ts` checks this.

## Plugging in a hosted service later (e.g. Sentry)

Everything goes through `capture(source, error)` in `createErrorLog`. To forward to a hosted tracker:

1. `npm install @sentry/node` and call `Sentry.init({ dsn: process.env.SENTRY_DSN, sendDefaultPii: false })` at the top of `server/index.ts` when `SENTRY_DSN` is set.
2. Pass a `log` option to `createErrorLog` that also calls `Sentry.captureMessage(entry.message, { level: "error", tags: { source: entry.source } })` with the already-scrubbed entry. Send the scrubbed entry, not the raw error: the raw message can hold transcript text or keys.
3. In the browser, `@sentry/react` can replace the `send` function given to `reportErrors`, again with `sendDefaultPii: false` and no session replay.
4. Turn off Sentry's automatic request-body, breadcrumb and console capture (`integrations` without `Console`/`Http` bodies) so nothing said in a room leaves the server.
