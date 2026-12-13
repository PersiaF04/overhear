# Privacy: what Overhear keeps, and for how long (#119)

Overhear rooms listen to people talk and turn it into text, notes and drawings. That is sensitive, so the rules
are simple and the same for everyone.

## Asking first

Before anyone's voice is used, they see: **"This room turns what you say into text and notes."** Accepting sets
`Participant.consentedAt` (`POST /api/rooms/:id/consent`). Until then a person can watch the room, but the server
refuses to turn on their listening or take their lines (403). Everyone can see who is listening
(`Participant.listening`), so nobody is recorded without it showing.

The voice helpers (`voice/overhear_voice.py`, `voice/shared_mic.py`) accept on join for the voices they add; whoever
runs them has asked the people at the table first.

## What is stored

| What | Where | For how long |
|---|---|---|
| The room: title, people's names and colours, the transcript, notes, drawings, proposals and votes, the build's status | The server's memory and `data/rooms/<id>.json` (#94); `data/rooms/<id>.keys.json` holds only hashes of join keys | Until the room is deleted, or `retentionDays` pass with no activity |
| Data a built One shot app saved | `data/apps-db/` on the server | Until the room is deleted |
| The built app itself | `/apps/<room>/` on the server, or the Vercel / GitHub account it was published to | The server copy goes with the room; copies published to Vercel or GitHub belong to that account's owner |

What people say leaves the server only for: browser speech recognition (each person's own browser does it, and the browser
maker may process the audio), ElevenLabs speech-to-text for the shared mic, and Claude, which reads the transcript to write
notes and drawings. None of them get keys or tokens.

## What is never stored

- **Audio.** Only the finished text lines reach the server.
- **Join keys** (each person's sign-in for the room): never in `RoomState`, logs or exports; on disk only as SHA-256 hashes.
- **Account tokens and app keys** (#52): memory only, never in `RoomState`, files, logs or exports.

## How long: retention

Every room has `RoomState.retentionDays`. It starts at the server's `OVERHEAR_RETENTION_DAYS` (30 if unset). The
host can lower it (`POST /api/rooms/:id/privacy`), never raise it above the server's setting. Once an hour the server
deletes every room whose last activity (`lastActivityAt`) is older than that, with all its files.

## Who can delete

The host, from the room (`POST /api/rooms/:id/delete`):

- **Delete the transcript**: every line said goes. Notes and drawings stay, but no longer point at what was said.
- **Delete the room**: everything above goes, from memory and disk, at once. Anyone still in the room is told and sent back
  to the start.

## Export

Anyone in the room can download it as JSON (`GET /api/rooms/:id/export`), with their own join key. The export is what
the room shows on screen; it has no keys or tokens.

## Waitlist

The landing page's waitlist (`POST /api/waitlist`, #122) keeps your email (lowercased) and the optional note you wrote,
with the time you signed up, in `data/waitlist.json` on the server. It is used only to tell you when Overhear opens up,
and is never logged. To stop sign-up floods the server remembers which IP addresses signed up in the last hour, in
memory only.

To be removed, ask the server's owner. They run
`curl --get -X DELETE --data-urlencode "email=you+tag@example.com" -H "x-overhear-admin-token: $OVERHEAR_ADMIN_TOKEN" https://<server>/api/waitlist`
(`--data-urlencode` keeps a `+` in the address from turning into a space)
(on when `OVERHEAR_ADMIN_TOKEN` is set), or delete your entry from `data/waitlist.json` by hand and restart the server.
