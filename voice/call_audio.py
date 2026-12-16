"""Call audio for the shared mic (#216): record the computer's sound output (a Zoom, Discord or Meet call) with the mic.

The mic stays the clock. Each mic read takes the call audio that arrived meanwhile (padded with silence when short,
oldest dropped past MAX_LAG) and mix() adds the two into one 16 kHz mono stream, so the speech engines, voice matching
and the echo guard see one mic, as before.
Pure Python, so tests need neither numpy nor a sound card.
"""
import threading
from array import array

RATE = 16000
MAX_LAG = 0.5  # seconds of call audio kept for the next mic read; older audio is dropped
LO, HI = -32768, 32767


def to_pcm16(samples):
    """soundcard's float samples (-1.0 to 1.0) -> int16 PCM bytes, clipped."""
    return array("h", (max(LO, min(HI, round(s * HI))) for s in samples)).tobytes()


def mix(mic, call):
    """Two int16 PCM chunks -> one as long as mic: summed as Python ints, so loud overlaps clip instead of wrapping.
    Missing call audio counts as silence; extra is ignored."""
    a, b = array("h", mic), array("h", call[:len(mic)])
    b.extend([0] * (len(a) - len(b)))
    return array("h", (max(LO, min(HI, x + y)) for x, y in zip(a, b, strict=True))).tobytes()


class Backlog:
    """Call audio not yet mixed. Capped at MAX_LAG, so a call clock running faster than the mic never builds lag."""

    def __init__(self, seconds=MAX_LAG):
        self.buf, self.lock, self.cap = bytearray(), threading.Lock(), int(RATE * seconds) * 2

    def add(self, pcm):
        with self.lock:
            self.buf += pcm
            del self.buf[:max(0, len(self.buf) - self.cap)]

    def take(self, n):
        """n bytes: what arrived, then silence."""
        with self.lock:
            out = bytes(self.buf[:n])
            del self.buf[:n]
        return out + bytes(n - len(out))

