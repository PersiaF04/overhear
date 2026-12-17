"""Local speech-to-text for the shared mic (#232): no audio leaves the laptop and nothing is billed.

A VAD cuts the mic into utterances at pauses (as ElevenLabs' commit_strategy=vad does), and a local model transcribes
each one. Each utterance becomes ElevenLabs-shaped words, so shared_mic.stable_lines groups the lines and matches the
voice exactly as it does for --batch: one speaker embedding per utterance (speakers.py).

Licence (#223): faster-whisper hard-requires PyAV, whose wheels bundle FFmpeg with libx264/libx265 (GPL). It is
installed with --no-deps (voice/requirements-local.txt), and a stub `av` module stands in: audio is passed as numpy,
which never touches PyAV. The VAD is the silero v6 ONNX model faster-whisper ships (MIT), run by onnxruntime.

Seams: a vad has probs(pcm) -> one speech probability per FRAME samples; a transcriber has text(pcm) -> str.
Both take mono 16 kHz int16 PCM bytes, so tests fake them and need neither numpy nor a model.
"""
import os
import sys
import types

FRAME = 512  # samples per VAD window: 32 ms at 16 kHz, what silero expects
CACHE = os.path.join(os.path.expanduser("~"), ".cache", "overhear", "whisper")
INSTALL = "pip install -r voice/requirements-local.txt (see its header: faster-whisper goes in with --no-deps)"
# One utterance (~2 s) embeds less steadily than a --batch speaker's 12 s chunk: on voice/testdata the same voice
# scored ~0.7 and the other ~0.2, so the speaker bank's default (0.75) would split one person into several.
THRESHOLD = 0.6
# Primes Whisper with the agents' names, as a sentence: "Helper, draw ..." rather than "Help her draw ..."
NAMES = "Helper, add that. Scribe, Sketcher, Architect and Engineer listen in."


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
        for frame, p in zip(frames, self.vad.probs(data[:n]) if n else [], strict=False):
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


def _audio(pcm):
    import numpy as np
    return np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0


def _whisper():
    sys.modules.setdefault("av", types.ModuleType("av"))  # never decodes files: see the licence note above
    import faster_whisper
    return faster_whisper


class SileroVad:
    def __init__(self):
        _whisper()
        from faster_whisper.vad import get_vad_model
        self.model = get_vad_model()

    def probs(self, pcm):
        return self.model(_audio(pcm)).tolist()


def default_model():
    """(model, device, compute type): distil-large-v3 on a CUDA GPU, else small.en int8 on the CPU."""
    import ctranslate2
    if ctranslate2.get_cuda_device_count() > 0:
        return "distil-large-v3", "cuda", "float16"
    return "small.en", "cpu", "int8"


class Whisper:
    def __init__(self, name=None):
        fw = _whisper()
        model, device, compute = default_model()
        print(f"Local speech-to-text: {name or model} on {device} (first run downloads it to {CACHE})")
        self.model = fw.WhisperModel(name or model, device=device, compute_type=compute, download_root=CACHE)

    def text(self, pcm):
        segments, _ = self.model.transcribe(_audio(pcm), language="en", beam_size=1, initial_prompt=NAMES,
                                            condition_on_previous_text=False)
        return " ".join(s.text.strip() for s in segments).strip()


def load(name=None):
    """(vad, transcriber) with the real models; SystemExit with the install line when the packages are missing."""
    try:
        return SileroVad(), Whisper(name)
    except ImportError as e:
        raise SystemExit(f"--stt local needs its packages ({e}): {INSTALL}") from e
