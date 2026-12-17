import os
import sys
import types
import unittest
import wave
from unittest import mock

import local_stt
from local_stt import FRAME, Utterances, words
from shared_mic import SHARED, stable_lines
from speakers import SpeakerBank, load_bank

RATE = 16000


def frames(n, level=0):
    """n VAD frames of int16 PCM; the fake VAD calls any non-zero frame speech."""
    return bytes([level, 0]) * FRAME * n


class FakeVad:
    def __init__(self):
        self.calls = 0

    def probs(self, pcm):
        self.calls += 1
        assert len(pcm) % (FRAME * 2) == 0, "the VAD only ever sees whole frames"
        return [1.0 if any(pcm[i:i + FRAME * 2]) else 0.0 for i in range(0, len(pcm), FRAME * 2)]


class UtterancesTest(unittest.TestCase):
    def test_a_pause_ends_an_utterance_with_a_short_lead_in(self):
        cut = Utterances(FakeVad())  # 0.6 s of quiet = 19 frames; lead 0.2 s = 6 frames
        self.assertEqual(cut.add(frames(30) + frames(20, 7)), [])
        got = cut.add(frames(19))
        self.assertEqual(got, [frames(6) + frames(20, 7) + frames(19)])
        self.assertEqual(cut.add(frames(40)), [])  # quiet after it: nothing more

    def test_odd_sized_reads_are_kept_until_they_fill_a_frame(self):
        cut, audio = Utterances(FakeVad()), frames(10, 7) + frames(19)
        got = [u for i in range(0, len(audio), 4000) for u in cut.add(audio[i:i + 4000])]
        self.assertEqual(got, [audio])

    def test_clicks_are_dropped(self):
        cut = Utterances(FakeVad())  # less than 0.25 s (8 frames) of speech
        self.assertEqual(cut.add(frames(3, 7) + frames(19)), [])

    def test_long_speech_is_cut_at_max_seconds(self):
        cut = Utterances(FakeVad(), max_seconds=1.0)  # 31 frames
        got = cut.add(frames(40, 7))
        self.assertEqual(got, [frames(31, 7)])
        self.assertEqual(cut.flush(), [frames(9, 7)])  # Ctrl+C: the rest still goes out

    def test_no_audio_no_vad_call(self):
        vad = FakeVad()
        self.assertEqual(Utterances(vad).add(b"\x00" * 100), [])
        self.assertEqual(vad.calls, 0)


class FakeEmbedder:
    """A voice is the first PCM byte; the vector points one way per voice."""

    def __init__(self):
        self.clips = []

    def embed(self, pcm, rate):
        self.clips.append(len(pcm))
        return [1.0, 0.0] if pcm[0] == 7 else [0.0, 1.0]


class LinesTest(unittest.TestCase):
    def test_one_utterance_is_one_timed_voice(self):
        pcm = frames(50, 7)
        self.assertEqual(words("Hi there.", pcm), [
            {"text": "Hi ", "type": "word", "speaker_id": "speaker_0", "start": 0.0, "end": 50 * FRAME / RATE},
            {"text": "there. ", "type": "word", "speaker_id": "speaker_0"}])
        self.assertEqual(words("  ", pcm), [])

    def test_each_utterance_is_embedded_once_and_voices_stay_stable(self):
        emb = FakeEmbedder()
        bank = SpeakerBank(emb, threshold=0.75)
        said = [("Let's build a booking page.", frames(50, 7)), ("Add a calendar.", frames(50, 9)),
                ("Nice. Helper, draw it.", frames(50, 7))]
        lines = [line for text, pcm in said for line in stable_lines(words(text, pcm), pcm, bank)]
        self.assertEqual(lines, [("voice_1", "Let's build a booking page."), ("voice_2", "Add a calendar."),
                                 ("voice_1", "Nice."), ("voice_1", "Helper, draw it.")])
        self.assertEqual(emb.clips, [50 * FRAME * 2] * 3)  # the whole utterance, once each

    def test_without_voice_matching_lines_go_to_the_shared_mic(self):  # #163, as --batch does
        pcm = frames(50, 7)
        self.assertEqual(stable_lines(words("Hello.", pcm), pcm, None), [(SHARED, "Hello.")])


class ModelTest(unittest.TestCase):
    def test_gpu_gets_distil_large_cpu_gets_small_int8(self):
        for count, want in [(1, ("distil-large-v3", "cuda", "float16")), (0, ("small.en", "cpu", "int8"))]:
            fake = types.SimpleNamespace(get_cuda_device_count=lambda c=count: c)
            with mock.patch.dict(sys.modules, {"ctranslate2": fake}):
                self.assertEqual(local_stt.default_model(), want)

    def test_missing_packages_say_how_to_install(self):
        with mock.patch.dict(sys.modules, {"faster_whisper": None}):
            with self.assertRaises(SystemExit) as e:
                local_stt.load()
        self.assertIn("requirements-local.txt", str(e.exception))

    def test_the_env_threshold_beats_the_local_default(self):
        with mock.patch.dict(os.environ, {"OVERHEAR_SPEAKER_THRESHOLD": "0.8"}):
            self.assertEqual(SpeakerBank(FakeEmbedder(), default=0.6).threshold, 0.8)
        with mock.patch.dict(os.environ, {"OVERHEAR_SPEAKER_THRESHOLD": ""}):
            self.assertEqual(SpeakerBank(FakeEmbedder(), default=0.6).threshold, 0.6)


@unittest.skipUnless(os.environ.get("OVERHEAR_SLOW_TESTS"), "set OVERHEAR_SLOW_TESTS=1 (needs requirements-local.txt)")
class RealModelTest(unittest.TestCase):
    def test_two_speakers_offline(self):
        """voice/testdata/two_speakers.wav: four lines, two Kokoro-82M voices (am_michael, bm_george; Apache-2.0)."""
        with wave.open(os.path.join(os.path.dirname(__file__), "testdata", "two_speakers.wav")) as f:
            pcm = f.readframes(f.getnframes())
        vad, stt = local_stt.load()
        bank = load_bank(local_stt.THRESHOLD)
        cut = Utterances(vad)
        said = cut.add(pcm) + cut.flush()
        lines = [line for u in said for line in stable_lines(words(stt.text(u), u), u, bank)]
        self.assertEqual(len(lines), 4)
        who = [s for s, _ in lines]
        self.assertEqual(who, [who[0], who[1], who[0], who[1]])
        self.assertNotEqual(who[0], who[1])
        self.assertRegex(lines[0][1].lower(), "booking page")
        self.assertRegex(lines[2][1].lower(), "^helper")


if __name__ == "__main__":
    unittest.main()
