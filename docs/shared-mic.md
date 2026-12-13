# One shared mic (#104)

`voice/shared_mic.py` listens to one laptop's mic in a meeting room and posts each voice as its own participant,
named "Speaker 1", "Speaker 2" and so on. It joins with `{ name, kind: "shared-mic-speaker" }`, so the room knows
these participants are voices, not people with their own browser (`Participant.kind`).

- **Stable speakers** (`voice/speakers.py`): ElevenLabs renumbers speakers in every chunk; with `--batch`, a voice
  embedding per speaker keeps "Speaker 2" the same person all session. Only while the host has voice matching on (#163,
  [privacy](privacy.md)): with it off, no embeddings are made, and since a chunk's speaker numbers mean nothing in the next chunk, its lines go
  to one "Shared mic" speaker (each turn still its own line).
  Embeddings stay in memory and are dropped when matching goes off or the program stops.
- **Streaming** (`voice/stream_stt.py`): the mic streams to ElevenLabs realtime speech-to-text over a WebSocket
  (`scribe_v3_live`, `commit_strategy=vad`, `diarize=true`, `include_timestamps=true`). After each pause it sends a
  `diarized_transcript` with speaker ids that hold all session (and `speakers_merged` when two turn out to be one
  voice), so lines go straight through the echo guard and show up within about 2 s; the voice bank is for `--batch`. `--batch` keeps the old ~12 s chunks
  (`POST /v1/speech-to-text`); it falls back to them without the `websockets` package or when ElevenLabs closes the realtime connection
  (voices heard after that join as new speakers, so claims and mutes have to be set again).
- **Echo guard** (`voice/echo.py`): lines that repeat what Overhear just said out loud are dropped.

## "That's me": claiming a voice

Someone who joined from their own browser taps a speaker chip and says "That's me":

`POST /api/rooms/:id/speakers/:speakerId/claim { participantId, voiceConsent: true }` with their own `x-overhear-key`.

- The host must have turned voice matching on (`RoomState.voiceMatching`); while it's off every claim gets 403, and
  turning it off undoes every claim.
- `voiceConsent: true` means the person agreed to have their voice linked to their name (#163). Without it: 400. The
  first claim sets their `voiceConsentAt`.

- The speaker gets `claimedBy: <their id>`.
- Every transcript line the speaker said moves to them: `speakerId` and `speakerName` become theirs, `ignored`
  follows their mute, and `voiceId` keeps the speaker's id so the move can be undone.
- Every later line shared_mic posts for that speaker is stored as theirs (same fields), so their mute and votes
  apply to their voice too.
- Only a person can claim (`kind` absent or `"person"`) and only a shared-mic speaker can be claimed (400 otherwise).
  A speaker someone else has claimed answers 409; claiming your own again is a no-op.

`POST ... { participantId, remove: true }` from the claimer or the host undoes it: `claimedBy` goes, and the lines
with that `voiceId` go back to the speaker.
