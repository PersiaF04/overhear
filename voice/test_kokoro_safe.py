import io
import unittest
import wave

import kokoro_safe


class KokoroSafeTest(unittest.TestCase):
    def test_guard_refuses_copyleft_packages_when_strict(self):
        installed = lambda name: object() if name == "phonemizer" else None  # noqa: E731
        with self.assertRaises(SystemExit) as stop:
            kokoro_safe.guard(strict=True, find=installed)
        self.assertIn("phonemizer", str(stop.exception))
        self.assertEqual(kokoro_safe.guard(strict=False, find=installed), ["phonemizer"])
        self.assertEqual(kokoro_safe.guard(strict=True, find=lambda name: None), [])

    def test_shims_disable_espeak_and_spell_numbers(self):
        modules = {}
        kokoro_safe.install_shims(modules)
        with self.assertRaises(RuntimeError):
            modules["misaki.espeak"].EspeakFallback(british=True)
        with self.assertRaises(RuntimeError):
            modules["misaki.espeak"].EspeakG2P(language="fr-fr")
        self.assertEqual(modules["num2words"].num2words(21, to="ordinal"), "twenty-first")

    def test_to_wav_is_24khz_16bit_mono(self):
        pcm = bytes(range(8))
        with wave.open(io.BytesIO(kokoro_safe.to_wav(pcm))) as w:
            self.assertEqual((w.getnchannels(), w.getsampwidth(), w.getframerate()), (1, 2, 24_000))
            self.assertEqual(w.readframes(4), pcm)


if __name__ == "__main__":
    unittest.main()
