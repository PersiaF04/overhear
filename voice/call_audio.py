"""Call audio for the shared mic (#216): record the computer's sound output (a Zoom, Discord or Meet call) with the mic.

The mic stays the clock. Each mic read takes the call audio that arrived meanwhile (padded with silence when short,
oldest dropped past MAX_LAG) and mix() adds the two into one 16 kHz mono stream, so the speech engines, voice matching
and the echo guard see one mic, as before. The sound output is read with the soundcard package
(voice/requirements-call.txt), imported only with --call: WASAPI loopback on Windows, the PulseAudio/PipeWire monitor
on Linux, or on a Mac a virtual device such as BlackHole named with --call (docs/shared-mic.md).
Pure Python, so tests need neither numpy nor a sound card.
"""
import sys
import threading
from array import array
from contextlib import contextmanager

RATE = 16000
BLOCK = RATE // 10  # call audio is read 0.1 s at a time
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


MAC = ("A Mac can't record its sound output: install a virtual device such as BlackHole and run --call BlackHole "
       "(docs/shared-mic.md).")


def loopback(device="", sc=None, platform=sys.platform):
    """The sound output as a soundcard microphone: device names one (part of its name), else the default output."""
    if not device and platform == "darwin":
        raise SystemExit(MAC)
    if sc is None:
        try:
            import soundcard as sc
        except ImportError:
            raise SystemExit("--call needs the soundcard package: pip install -r voice/requirements-call.txt") from None
    name = device or sc.default_speaker().name
    try:
        return sc.get_microphone(name, include_loopback=True)
    except IndexError:
        raise SystemExit(f"No sound output or device matches {name!r} (docs/shared-mic.md).") from None


def capture(recorder, backlog, stop):
    """Runs on its own thread until stop is set: the sound output, 0.1 s at a time, into backlog."""
    try:
        while not stop.is_set():
            backlog.add(to_pcm16(recorder.record(BLOCK).ravel().tolist()))
    except Exception as e:  # noqa: BLE001 - the mic carries on alone, and says so
        print(f"call audio stopped: {e}")


@contextmanager
def open_input(call=None, sd=None, sc=None):
    """Yields read(frames) -> int16 PCM bytes from the default mic, mixed with the sound output when call is not None
    ("" = the default output, else a device name)."""
    if sd is None:
        import sounddevice as sd
    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16") as mic:
        def read_mic(n):
            return mic.read(n)[0].tobytes()

        if call is None:
            yield read_mic
            return
        backlog, stop = Backlog(), threading.Event()
        with loopback(call, sc).recorder(samplerate=RATE, channels=1) as recorder:
            t = threading.Thread(target=capture, args=(recorder, backlog, stop), daemon=True)
            t.start()
            try:
                yield lambda n: mix(read_mic(n), backlog.take(2 * n))
            finally:
                stop.set()
                t.join(1)
