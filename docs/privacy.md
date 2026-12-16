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

`voice/shared_mic.py --call` (#216) also records the laptop's sound output, so it transcribes **every caller** on a
Zoom, Discord or Meet call, not only the people in the room. It also hears anything else the laptop plays. Whoever runs
it consents for those voices too, so they must tell the remote callers first, before starting it, and stop when asked.
Some places and some workplaces need everyone on a call to agree before it is recorded or transcribed.

## Voice matching is off unless the host turns it on (#163)

Telling voices apart ("Speaker 1 said this, Speaker 2 said that") is all the shared mic does by default. Linking a voice
to a named person, or keeping a voice print to recognise someone later, may count as biometric data under UK and EU law,
so it needs two separate yeses:

- **The host** turns voice matching on for the room (`RoomState.voiceMatching`, `POST /api/rooms/:id/voice-matching`).
  It starts off. Turning it off undoes every "That's me", so each voice's lines go back to "Speaker N".
- **Each person** who says "That's me" agrees first, on top of the transcription consent above. The claim must carry
  `voiceConsent: true`; without it the server refuses (400), and while matching is off it refuses every claim (403).
  Agreeing sets `Participant.voiceConsentAt`.

While matching is off, `voice/shared_mic.py` keeps no voice embeddings at all: it doesn't even load the voice model, and
speakers are separated only by ElevenLabs' speaker labels (with `--batch`, whose labels restart every chunk, the lines
all go to one "Shared mic" speaker). When matching is on, the embeddings live in the program's
memory only. They are dropped the moment the host turns matching off and when the program stops, and are never written
to disk or sent to the server. Overhear never guesses emotion or mood from the sound of anyone's voice.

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
- **Voice embeddings** (#163): memory only, on the laptop running the shared mic, and only while voice matching is on.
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
