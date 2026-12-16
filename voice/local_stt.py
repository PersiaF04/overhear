"""Local speech-to-text for the shared mic (#232): no audio leaves the laptop and nothing is billed.

A VAD cuts the mic into utterances at pauses (as ElevenLabs' commit_strategy=vad does), and a local model transcribes
each one. Each utterance becomes ElevenLabs-shaped words, so shared_mic.stable_lines groups the lines and matches the
voice exactly as it does for --batch: one speaker embedding per utterance (speakers.py).

Seams: a vad has probs(pcm) -> one speech probability per FRAME samples; a transcriber has text(pcm) -> str.
Both take mono 16 kHz int16 PCM bytes, so tests fake them and need neither numpy nor a model.
"""
FRAME = 512  # samples per VAD window: 32 ms at 16 kHz, what silero expects


class Utterances:
    """Mic PCM in; each utterance's PCM out once a pause ends it (or it reaches max_seconds)."""

    def __init__(self, vad, rate=16000, threshold=0.5, silence=0.6, min_speech=0.25, max_seconds=25.0, lead=0.2):
        per_second = rate / FRAME
        self.vad, self.threshold = vad, threshold
        self.silence = round(silence * per_second)  # quiet frames that end an utterance
        self.min_speech = round(min_speech * per_second)  # less speech than this is a click or a breath: dropped
        self.max_frames = int(max_seconds * per_second)  # Whisper reads 30 s at most
        self.lead = round(lead * per_second)  # quiet kept before speech, so the first word isn't clipped
        self.rest, self.frames, self.speech, self.quiet = b"", [], 0, 0

    def add(self, pcm):
        """Feeds mic PCM; returns the utterances that ended in it."""
        data = self.rest + pcm
        n = len(data) - len(data) % (FRAME * 2)
        self.rest, out = data[n:], []
        frames = [data[i:i + FRAME * 2] for i in range(0, n, FRAME * 2)]
        for frame, p in zip(frames, self.vad.probs(data[:n]) if n else []):
            self.frames.append(frame)
            if p >= self.threshold:
                self.speech, self.quiet = self.speech + 1, 0
            else:
                self.quiet += 1
            if not self.speech:
                del self.frames[:max(0, len(self.frames) - self.lead)]
            elif self.quiet >= self.silence or len(self.frames) >= self.max_frames:
                out += self.flush()
        return out

    def flush(self):
        """Ends the current utterance (also on Ctrl+C): [its PCM] if it held enough speech, else []."""
        pcm = b"".join(self.frames) if self.speech >= self.min_speech else None
        self.frames, self.speech, self.quiet = [], 0, 0
        return [pcm] if pcm else []


def words(text, pcm, rate=16000):
    """One utterance as ElevenLabs words from one voice ("speaker_0"). Only the first word is timed, over the whole
    utterance, so speakers.py embeds the utterance once (word times would repeat its audio per word)."""
    out = [{"text": t + " ", "type": "word", "speaker_id": "speaker_0"} for t in text.split()]
    if out:
        out[0].update(start=0.0, end=len(pcm) / 2 / rate)
    return out

