# After the meeting: recap and export (#121)

When the talking stops, the room should leave something behind that people outside it can read, and the todos
should land where the team already tracks work.

## Recap

`GET /api/rooms/:id/recap?participantId=<id>&format=json|md`, with the person's join key in the `x-overhear-key`
header (the same key every POST sends). Members only: anyone else gets 403, because the recap holds the whole
meeting.

- `format=json` (the default) returns a `Recap` (src/shared/contract.ts).
- `format=md` returns `text/markdown`: the same content as a page to paste into an email, a doc or a PR.

What it holds, all taken straight from `RoomState`:

| Section | From |
| --- | --- |
| Title, date, people | `title`, first transcript line, `participants` |
| Decisions, todos, open questions, ideas, flags | `notes` by kind; todos sorted high, normal, low |
| Drawings | `drawings`: title and current version |
| Built app | `build.url` and `build.versions` |
| Summary | two to four sentences from the model; in a lean room, a template (below) |

The recap itself is deterministic: the same room gives the same Markdown. Only the summary comes from the model.
It runs through the shared model runner with the room's id (so a room's own Anthropic key pays for it), is cached
per room `version`, and is simply left out if the model fails or is off. The recap never waits on more than one
model call.

In a lean room (`engineFor`, docs/lean-mode.md) the summary makes no model call (#231): it is
"Decided: … Next: … Still open: …" from the first three decisions, todos (by priority) and open questions.
A kind with no notes is left out, and a room with none of them has no summary.

## Export todos to GitHub issues

`POST /api/rooms/:id/export/github-issues { participantId, repo: "owner/name", todoIds? }`, host only.

- Uses the room's GitHub connection (docs/accounts.md) through the REST API. Without one:
  400 "Connect GitHub in Accounts first".
- Creates one issue per todo (every todo when `todoIds` is absent). The title is the todo's text; the body says
  who raised it, its priority and the room it came from.
- Idempotent per todo: the issue URL is kept on the note as `Note.exported.github`, and a todo that has one is
  skipped and returned with `created: false`.
- Returns `{ issues: ExportedIssue[] }`. If GitHub refuses (no access to the repo, wrong name), 502 with GitHub's
  reason in plain words; issues made before the failure stay recorded on their notes.

## Next

- Export to Linear (todos) and Notion (the recap as a page).
- Drawings as PNG and SVG in the recap and as attachments.
- Emailing the recap to everyone in the room.
