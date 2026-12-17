"""Kokoro-82M (Apache-2.0) for the local voice (#233), with no GPL or LGPL code in the chain.

kokoro 0.9.4 requires misaki[en], which pulls in phonemizer-fork and espeakng-loader (espeak-ng, GPL-3.0) and
num2words (LGPL-2.1), and kokoro.pipeline imports misaki.espeak when it loads. So voice/requirements-tts.txt
installs kokoro and misaki with --no-deps, and before kokoro is imported we register:
- a stub `misaki.espeak` whose classes refuse to load. KPipeline then runs misaki's own English lexicon with
  fallback=None: an out-of-vocabulary word is skipped, never sent to espeak. Non-English voices fail to load.
- `numwords` as `num2words`, our own English number speller.
`guard` refuses to start when any of those packages can be imported (OVERHEAR_TTS_STRICT=0 only warns).
"""
import importlib.util
import io
import sys
import types
import wave

import numwords

FORBIDDEN = ("phonemizer", "espeakng_loader", "num2words")  # GPL-3.0, GPL-3.0 (espeak-ng), LGPL-2.1
SAMPLE_RATE = 24_000
VOICE = "bm_george"  # British male, close to the ElevenLabs "George"; a* voices are American


def guard(strict=True, find=importlib.util.find_spec):
    """Call before install_shims (the num2words shim would count as installed)."""
    found = [m for m in FORBIDDEN if find(m) is not None]
    if found:
        msg = f"copyleft packages installed: {', '.join(found)}. Use a clean venv with voice/requirements-tts.txt."
        if strict:
            raise SystemExit(msg)
        print(f"WARNING: {msg}", file=sys.stderr)
    return found


class _NoEspeak:
    def __init__(self, *args, **kwargs):
        raise RuntimeError("espeak-ng is GPL-3.0 and disabled in Overhear")


def install_shims(modules=sys.modules):
    espeak = types.ModuleType("misaki.espeak")
    espeak.EspeakFallback = espeak.EspeakG2P = _NoEspeak
    modules["misaki.espeak"] = espeak
    modules["num2words"] = numwords


def to_wav(pcm, rate=SAMPLE_RATE):
    """16-bit mono PCM -> WAV bytes, with the stdlib (soundfile would bring libsndfile, LGPL-2.1)."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class Kokoro:
    """The model seam: speak(text) -> 16-bit mono PCM at SAMPLE_RATE. Downloads the weights on first run."""

    def __init__(self, voice=VOICE):
        install_shims()
        from kokoro import KPipeline  # noqa: E402 (after the shims)
        self.voice = voice
        self.pipeline = KPipeline(lang_code=voice[0], repo_id="hexgrad/Kokoro-82M")

    def speak(self, text):
        import numpy as np
        parts = [r.audio.numpy() for r in self.pipeline(text, voice=self.voice) if r.audio is not None]
        audio = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
        return (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
