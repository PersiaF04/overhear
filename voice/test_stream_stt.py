import base64
import json
import unittest
from urllib.parse import parse_qs, urlparse

import stream_stt
from shared_mic import group_lines
from stream_stt import Segments, audio_message, realtime_url


def w(text, spk, start, end, kind="word"):
    return {"text": text, "type": kind, "speaker_id": spk, "start": start, "end": end, "logprob": 0}


class RealtimeTest(unittest.TestCase):
    def test_url_asks_for_vad_commits_diarization_and_timestamps(self):
        u = urlparse(realtime_url())
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        self.assertEqual(f"{u.scheme}://{u.netloc}{u.path}", "wss://api.elevenlabs.io/v1/speech-to-text/realtime")
        self.assertEqual((q["model_id"], q["audio_format"], q["commit_strategy"], q["diarize"], q["include_timestamps"]),
                         ("scribe_v3_live", "pcm_16000", "vad", "true", "true"))

    def test_audio_message(self):
        m = json.loads(audio_message(b"\x01\x00\x02\x00"))
        self.assertEqual(m, {"message_type": "input_audio_chunk", "audio_base_64": base64.b64encode(b"\x01\x00\x02\x00").decode(),
                             "commit": False, "sample_rate": 16000})

    def test_diarized_segment_gives_words_and_its_audio(self):
        seg = Segments(rate=10)  # 10 samples a second keeps the byte maths readable
        seg.add_audio(bytes(range(60)))  # 3 s
        self.assertIsNone(seg.handle({"message_type": "partial_transcript", "text": "hi"}))
        self.assertIsNone(seg.handle({"message_type": "committed_transcript", "text": "hi there"}))
        words, pcm = seg.handle({"message_type": "diarized_transcript", "segment_index": 0, "text": "hi there", "words": [
            w("Hi", "speaker_0", 1.0, 1.4), w(" ", "speaker_0", 1.4, 1.5, "spacing"), w("there", "speaker_1", 1.5, 2.0)]})
        self.assertEqual(pcm, bytes(range(20, 40)))  # 1.0 s to 2.0 s
        self.assertEqual([(x["start"], x["end"]) for x in words], [(0.0, 0.4), (0.4, 0.5), (0.5, 1.0)])
        self.assertEqual(group_lines(words), [("speaker_0", "Hi"), ("speaker_1", "there")])

    def test_merged_speakers_and_trimmed_audio(self):
        stream_stt.KEEP_SECONDS, keep = 2, stream_stt.KEEP_SECONDS
        try:
            seg = Segments(rate=10)
            seg.add_audio(bytes(range(60)))  # 3 s, only the last 2 s kept
            self.assertEqual(seg.offset, 10)
            seg.handle({"message_type": "speakers_merged", "from_speaker_id": "speaker_2", "to_speaker_id": "speaker_1"})
            seg.handle({"message_type": "speakers_merged", "from_speaker_id": "speaker_1", "to_speaker_id": "speaker_0"})
            words, pcm = seg.handle({"message_type": "diarized_transcript", "segment_index": 1, "text": "ok",
                                     "words": [w("ok", "speaker_2", 2.0, 2.5)]})
        finally:
            stream_stt.KEEP_SECONDS = keep
        self.assertEqual(words[0]["speaker_id"], "speaker_0")
        self.assertEqual(pcm, bytes(range(40, 50)))

    def test_unresolved_speaker_stays_with_the_word_before(self):
        words, _ = Segments(rate=10).handle({"message_type": "diarized_transcript", "segment_index": 2, "text": "a b", "words": [
            w("a", "speaker_3", 0.0, 0.1), w("b", None, 0.1, 0.2)]})
        self.assertEqual([x["speaker_id"] for x in words], ["speaker_3", "speaker_3"])

    def test_errors_are_reported_not_raised(self):
        self.assertIsNone(Segments().handle({"message_type": "quota_exceeded", "error": "out of credits"}))


if __name__ == "__main__":
    unittest.main()
