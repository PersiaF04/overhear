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

## Local speech-to-text (`--stt local`)

`--stt local`, or `OVERHEAR_STT=local` in `voice/.env`, sends no audio to ElevenLabs (#232). Each laptop picks its own,
because the model runs on that laptop. `voice/local_stt.py` does the work:

- silero VAD (the v6 ONNX model bundled with faster-whisper) cuts the mic at each pause of about 0.6 s, or every 25 s.
- faster-whisper transcribes each cut. Defaults: `small.en` int8 on a CPU, `distil-large-v3` float16 on a CUDA GPU.
  Change it with `--stt-model`. Models download once to `~/.cache/overhear/whisper`, then it works offline.
- Each cut is one voice. While voice matching is on, `speakers.py` embeds the cut once and matches it to the
  session's voices, as `--batch` does. The threshold defaults to 0.6 here, because a 2 s cut embeds less steadily
  than a 12 s chunk; `OVERHEAR_SPEAKER_THRESHOLD` overrides it. Local never posts
  undivided "Shared mic" lines: while voice matching is off it pauses, transcribes nothing and says so, then
  resumes when the host turns matching back on.
- Lines, joins and the echo guard are the same as `--batch`, so nothing changes on the server.

Install: `pip install --no-deps faster-whisper==1.2.1`, then `pip install -r voice/requirements-local.txt`. Add
`voice/requirements-speakers.txt` too: local refuses to start without it, because it is what tells speakers apart. `--no-deps` matters: faster-whisper requires PyAV, and
PyAV's wheels bundle FFmpeg built with libx264/libx265 (GPL). Mic audio never needs it, so a stub stands in.

**Latency**, measured from the end of speech to the line being posted. The 9 s two-voice test clip
(`voice/testdata/two_speakers.wav`) was played in real time on an Intel i5-8365U laptop CPU (4 cores), with voice
matching on:

| Engine | Each line | Keeps up with back-and-forth? |
|---|---|---|
| ElevenLabs realtime (default) | about 2 s (above) | yes |
| local `small.en` (default on a CPU) | 6.4 s for the first line; then about 5 s of work per line | no: 4 quick turns were 15 s behind by the last |
| local `--stt-model base.en` | 2.3 to 2.8 s | yes |

Whisper always reads a 30 s window, so each line costs about the same however short it is: about 4.5 s with
`small.en` on this CPU and about 1.5 s with `base.en`. A newer laptop or a GPU closes the gap. On a slow CPU, use
`base.en`, which is somewhat less accurate on real speech. If the model falls 5 lines behind, new lines are dropped,
and each drop is printed.

**Known gaps.** Local transcription has no diarisation. Two people talking over each other in one cut become one
speaker, where ElevenLabs would split them. Local needs voice matching on to run at all. Rare names can
come out wrong. Whisper is primed with the agents' names, so "Helper, ..." is still heard as a directive.

## Calls (`--call`)

On a Zoom, Discord or Meet call, one laptop runs the shared mic with `--call` (alias `--loopback`), with any engine
(#216). `voice/call_audio.py` records the laptop's sound output alongside the mic and mixes both into the one 16 kHz
mono stream, so remote callers are separated into speakers exactly like people in the room. The call app needs no
change. Install `pip install -r voice/requirements-call.txt`: the `soundcard` package (BSD-3-Clause, with cffi MIT-0).

- **Windows**: WASAPI loopback of the default output. `--call "Headphones"` records another output, by part of its name.
- **Linux**: the PulseAudio or PipeWire (pipewire-pulse) monitor of the default output.
- **macOS** has no loopback. Install a virtual audio device, send the call to it, and name it: `--call BlackHole`.
  [BlackHole](https://github.com/ExistentialAudio/BlackHole) is free but GPL-3.0: it is a separate app you install, never
  bundled or required by Overhear. Rogue Amoeba's Loopback (paid, proprietary) works the same way. In Audio MIDI Setup,
  make a Multi-Output Device of your speakers and BlackHole, and pick it as the call app's speaker so you still hear it.

How it works: the mic is the clock. A thread reads the output 0.1 s at a time; each mic read takes the call audio that
arrived meanwhile (padded with silence, never more than 0.5 s behind) and adds the two, clipping rather than wrapping
when both are loud.

- **Wear headphones** on that laptop. Through its speakers, the mic hears remote callers a second time, a little late.
- **Echo guard** still applies: Overhear's spoken replies come through the sound output at full volume, and are dropped
  like any line that repeats what the room just said.
- Everything the laptop plays is heard: mute notifications and music.
- **Privacy**: this transcribes every caller, so tell them first ([privacy](privacy.md)).

Manual test: start a call with a second device, run `shared_mic.py --room ABCDE --call`, and speak from each end. The
remote voice should show up as its own speaker. Without `--call`, it only gets in by leaking from the speakers.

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
