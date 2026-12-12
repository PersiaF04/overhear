# Room control: see the agents, edit the notes, open every version (contract)

From user feedback: click into each agent, control what is in the notes, and see every change.

## Agents
`AgentStatus.log`: the agent's last 20 actions in plain words ("Drew a mockup: Desk finder", "Waiting for approval",
"Skipped: nothing new since the last sketch"). The UI opens it from the agent's chip in the top bar.

## Notes (ideas, decisions, questions, todos, flags)
`POST /api/rooms/:id/notes/:noteId` `{ participantId, text?, kind?, priority?, remove?: true }` (any member).
- `text` edits it, `kind` moves it to another list, `priority` is "high" | "normal" | "low", `remove: true` deletes it.
- Returns the note (200), or 204 when removed. Edited notes get `editedBy`. Agents keep adding notes as before.

## Versions
Every `BuildVersion.url` opens that exact version. Laptop-hosted apps: `/apps/:roomId/v/:n/`; the plain
`/apps/:roomId/` is always the latest.
