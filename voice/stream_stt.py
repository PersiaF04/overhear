"""ElevenLabs realtime speech-to-text for the shared mic (#104): lines within ~2 s instead of ~12 s chunks.

WebSocket wss://api.elevenlabs.io/v1/speech-to-text/realtime (model scribe_v3_live: the only realtime model with diarize). We stream 16 kHz PCM in
input_audio_chunk messages; with commit_strategy=vad it commits each stretch of speech after a short pause, and with
diarize=true it then sends a diarized_transcript whose words carry speaker_id and start/end seconds. Its speaker ids
hold for the whole session, and speakers_merged says when two of them turn out to be one voice.
Word times count from the start of the session: Segments keeps the recent audio so speakers.py can embed each voice.
"""
import base64
import json
from urllib.parse import urlencode

REALTIME_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime"
KEEP_SECONDS = 120  # audio kept for voice matching; a committed segment is never longer than this


def realtime_url(rate=16000, silence_secs=0.6):
    """The WebSocket URL with the session settings in its query string."""
    return REALTIME_URL + "?" + urlencode({
        "model_id": "scribe_v3_live", "audio_format": f"pcm_{rate}", "commit_strategy": "vad",
        "vad_silence_threshold_secs": silence_secs, "include_timestamps": "true", "diarize": "true",
    })


def audio_message(pcm, rate=16000):
    """One input_audio_chunk of mono int16 PCM; the server commits on its own (vad)."""
    return json.dumps({"message_type": "input_audio_chunk", "audio_base_64": base64.b64encode(pcm).decode(),
                       "commit": False, "sample_rate": rate})


class Segments:
    """Turns realtime messages into (words, pcm) per committed segment, with times relative to that pcm."""

    def __init__(self, rate=16000):
        self.rate = rate
        self.audio = bytearray()
        self.offset = 0  # samples dropped from the front of self.audio
        self.merges = {}  # from speaker_id -> to speaker_id

    def add_audio(self, pcm):
        self.audio.extend(pcm)
        extra = len(self.audio) // 2 - KEEP_SECONDS * self.rate
        if extra > 0:
            del self.audio[:extra * 2]
            self.offset += extra

    def speaker(self, sid):
        seen = set()
        while sid in self.merges and sid not in seen:  # merges chain: a -> b, then b -> c
            seen.add(sid)
            sid = self.merges[sid]
        return sid

    def handle(self, msg):
        """A parsed server message -> (words, pcm) for a finished segment, else None. Errors are printed."""
        kind = msg.get("message_type")
        if kind == "speakers_merged":
            self.merges[msg.get("from_speaker_id")] = msg.get("to_speaker_id")
        elif kind != "diarized_transcript" and ("error" in msg or kind in ("warning", "insufficient_audio_activity")):
            print(f"realtime speech-to-text: {kind}: {msg.get('error') or msg.get('warning') or ''}")
        if kind != "diarized_transcript":
            return None
        words, last = [], "speaker_0"
        for w in msg.get("words") or []:  # an unresolved (null) speaker stays with the word before it
            last = self.speaker(w.get("speaker_id") or last)
            words.append(dict(w, speaker_id=last))
        timed = [w for w in words if w.get("start") is not None and w.get("end") is not None]
        if not timed:
            return words, b""
        t0 = min(w["start"] for w in timed)
        a = max(0, int(t0 * self.rate) - self.offset)  # in samples
        b = max(a, int(max(w["end"] for w in timed) * self.rate) - self.offset)
        for w in timed:
            w["start"], w["end"] = round(w["start"] - t0, 3), round(w["end"] - t0, 3)
        return words, bytes(self.audio[a * 2:b * 2])
