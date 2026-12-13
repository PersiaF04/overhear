import array
import unittest

from shared_mic import Matching, stable_lines
from speakers import SpeakerBank, cosine, speaker_audio

RATE = 100  # tiny sample rate keeps the fake audio small
ALICE, BOB, CAROL = 1000, 2000, 3000  # each fake voice is a constant sample value


class FakeEmbedder:
    """One axis per fake voice: the vector counts samples of each value."""

    def embed(self, pcm, rate):
        s = array.array("h", pcm)
        return [s.count(ALICE), s.count(BOB), s.count(CAROL)]


def chunk(turns):
    """turns: [(speaker_id, voice, text, seconds)] -> (ElevenLabs words with timestamps, int16 pcm)."""
    words, samples, t = [], array.array("h"), 0.0
    for spk, voice, text, secs in turns:
        words.append({"text": text, "type": "word", "speaker_id": spk, "start": t, "end": t + secs})
        samples.extend([voice] * int(secs * RATE))
        t += secs
    return words, samples.tobytes()


class SpeakerAudioTest(unittest.TestCase):
    def test_cuts_each_speakers_words_from_the_chunk(self):
        words, pcm = chunk([("speaker_0", ALICE, "Hi.", 1), ("speaker_1", BOB, "Yo.", 2)])
        clips = speaker_audio(words + [{"text": " ", "type": "spacing", "speaker_id": "speaker_0"}], pcm, RATE)
        self.assertEqual({k: len(v) // 2 for k, v in clips.items()}, {"speaker_0": 100, "speaker_1": 200})

    def test_cosine(self):
        self.assertAlmostEqual(cosine([1, 0], [2, 0]), 1.0)
        self.assertEqual(cosine([1, 0], [0, 1]), 0.0)
        self.assertEqual(cosine([0, 0], [1, 1]), 0.0)


class SpeakerBankTest(unittest.TestCase):
    def test_same_voice_keeps_its_id_when_chunk_numbers_swap(self):
        bank = SpeakerBank(FakeEmbedder(), threshold=0.75)
        first = stable_lines(*chunk([("speaker_0", ALICE, "Hello.", 2), ("speaker_1", BOB, "Hi.", 2)]), bank, RATE)
        # Next chunk ElevenLabs calls Bob speaker_0 and Alice speaker_1.
        second = stable_lines(*chunk([("speaker_0", BOB, "Shall we?", 2), ("speaker_1", ALICE, "Yes.", 2)]), bank, RATE)
        self.assertEqual(first, [("voice_1", "Hello."), ("voice_2", "Hi.")])
        self.assertEqual(second, [("voice_2", "Shall we?"), ("voice_1", "Yes.")])

    def test_distinct_voices_stay_distinct_and_new_voice_is_new(self):
        bank = SpeakerBank(FakeEmbedder(), threshold=0.75)
        stable_lines(*chunk([("speaker_0", ALICE, "One.", 2)]), bank, RATE)
        lines = stable_lines(*chunk([("speaker_0", BOB, "Two.", 2), ("speaker_1", CAROL, "Three.", 2)]), bank, RATE)
        self.assertEqual(lines, [("voice_2", "Two."), ("voice_3", "Three.")])

    def test_short_turn_joins_nearest_voice_instead_of_a_new_one(self):
        bank = SpeakerBank(FakeEmbedder(), threshold=0.75)
        stable_lines(*chunk([("speaker_0", ALICE, "Hello there.", 2)]), bank, RATE)
        self.assertEqual(stable_lines(*chunk([("speaker_3", BOB, "Yeah.", 0.5)]), bank, RATE), [("voice_1", "Yeah.")])

    def test_long_turn_claims_its_voice_before_a_short_one_and_chunk_speakers_never_merge(self):
        bank = SpeakerBank(FakeEmbedder(), threshold=0.75)
        stable_lines(*chunk([("speaker_0", ALICE, "Hello there.", 2)]), bank, RATE)
        lines = stable_lines(*chunk([("speaker_0", ALICE, "Mm.", 0.5), ("speaker_1", ALICE, "As I said.", 2)]),
                             bank, RATE)
        self.assertEqual(lines, [("voice_2", "Mm."), ("voice_1", "As I said.")])

    def test_without_a_bank_lines_go_to_the_shared_mic_not_a_reused_chunk_number(self):  # Devin Review #183
        # speaker_0 is Alice in one chunk and Bob in the next: neither may land on the other's participant.
        self.assertEqual(stable_lines(*chunk([("speaker_0", ALICE, "Hi.", 1)]), None, RATE), [("mic", "Hi.")])
        self.assertEqual(stable_lines(*chunk([("speaker_0", BOB, "Yo.", 1)]), None, RATE), [("mic", "Yo.")])

    def test_forget_drops_every_embedding_and_new_voices_get_new_ids(self):  # #163
        bank = SpeakerBank(FakeEmbedder(), threshold=0.75)
        stable_lines(*chunk([("speaker_0", ALICE, "One.", 2)]), bank, RATE)
        bank.forget()
        self.assertEqual(bank.voices, {})
        self.assertEqual(stable_lines(*chunk([("speaker_0", BOB, "Two.", 2)]), bank, RATE), [("voice_2", "Two.")])


class MatchingTest(unittest.TestCase):  # #163: no embeddings unless the host turned voice matching on
    def test_off_never_loads_the_model_or_embeds(self):
        loads = []
        m = Matching(lambda: loads.append(1))
        self.assertIsNone(m.bank_for(False))
        self.assertEqual(loads, [])
        self.assertEqual(stable_lines(*chunk([("speaker_0", ALICE, "Hi.", 2)]), m.bank_for(False), RATE),
                         [("mic", "Hi.")])

    def test_turning_it_off_and_ending_drop_the_bank(self):
        m = Matching(lambda: SpeakerBank(FakeEmbedder(), threshold=0.75))
        stable_lines(*chunk([("speaker_0", ALICE, "Hi.", 2)]), m.bank_for(True), RATE)
        self.assertEqual(len(m.bank.voices), 1)
        self.assertIsNone(m.bank_for(False))
        self.assertEqual(m.bank.voices, {})
        stable_lines(*chunk([("speaker_0", BOB, "Yo.", 2)]), m.bank_for(True), RATE)
        m.drop()
        self.assertEqual(m.bank.voices, {})


if __name__ == "__main__":
    unittest.main()
