# One shot: a working app with its own backend (contract)

"One shot" builds a page **and** gives it a real backend: data that is saved and shared live
between everyone using the app. The AI writes only the page, against a small fixed kit; the
backend behind the kit is a swappable provider (built-in now; Vercel, Supabase later, see #52).

## Starting it
`POST /api/rooms/:id/build` `{ participantId, mode?: "page" | "oneshot" }` (host only; default "page").
`BuildState.mode` reports it. Changes ("Change something…") keep the mode.

## The kit (what built apps call; injected into the page as `window.db`)
- `await db.list(collection)` → items, each `{ id, ...fields, createdAt }`
- `await db.add(collection, fields)` → the new item
- `await db.update(collection, id, patch)` → the item
- `await db.remove(collection, id)`
- `db.watch(collection, (items) => …)` → calls back now and whenever the data changes (polls ~2 s); returns a stop function

## Built-in provider (HTTP, CORS open; reached through the same /apps rewrite as the page)
- `GET  /apps/:roomId/db/:collection` → `{ items }`
- `POST /apps/:roomId/db/:collection` body fields → item (201)
- `PATCH /apps/:roomId/db/:collection/:itemId` → item; `DELETE` → 204
- Stored on the Overhear server (survives restarts). Limits: 30 collections, 500 items each, 8 KB per item.
- Collection names: `[a-z0-9_-]{1,40}`.

## UI (plain words)
- Next to Build: a "One shot" choice, explained as "a working app that saves its data".
- While live in one shot: "What it saves" lists `BuildState.data` (e.g. "orders · 12").
