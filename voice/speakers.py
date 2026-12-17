"""Stable speakers on one shared mic (#104): ElevenLabs renumbers speakers in every chunk, so each chunk's
diarised speakers are matched to known voices by a speaker embedding (cosine similarity); a new voice is a new speaker.

An embedder is anything with embed(pcm: bytes, sample_rate: int) -> list[float]; pcm is mono int16.
"""
import math
import os

MIN_SECONDS = 1.0  # shorter turns give noisy embeddings: they join the nearest free voice and never move one
MAX_WEIGHT = 10  # running mean over at most the last ~10 turns, so a voice can drift with the room


def cosine(a, b):
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def speaker_audio(words, pcm, rate):
    """{chunk speaker_id: that speaker's int16 audio}, cut from the chunk with the words' start/end seconds."""
    out = {}
    for w in words:
        if w.get("type") != "word" or w.get("start") is None or w.get("end") is None:
            continue
        a, b = max(0, int(w["start"] * rate)) * 2, int(w["end"] * rate) * 2
        out.setdefault(w.get("speaker_id") or "speaker_0", bytearray()).extend(pcm[a:b])
    return {k: bytes(v) for k, v in out.items() if v}


class SpeakerBank:
    """Known voices for this session: 'voice_N' -> running mean embedding."""

    def __init__(self, embedder, threshold=None, default=0.75):
        # Read at construction, after main() has loaded voice/.env; it overrides the caller's default.
        env = os.environ.get("OVERHEAR_SPEAKER_THRESHOLD")
        self.threshold = threshold if threshold is not None else float(env) if env else default
        self.embedder = embedder
        self.voices = {}  # voice id -> [vector, weight]; memory only, never written to disk (#163)
        self.dropped = 0  # voices forgotten so far, so a new voice never reuses an old one's id

    def forget(self):
        """#163: drops every stored voice embedding (voice matching turned off, or the session ended)."""
        self.dropped += len(self.voices)
        self.voices.clear()

    def _add(self, vec, weight):
        vid = f"voice_{self.dropped + len(self.voices) + 1}"
        self.voices[vid] = [vec, weight]  # weight 0: from a short turn, so its first long turn replaces it
        return vid

    def _update(self, vid, vec):
        mean, n = self.voices[vid]
        n = min(n + 1, MAX_WEIGHT)
        self.voices[vid] = [[m + (x - m) / n for m, x in zip(mean, vec, strict=False)], n]

    def match(self, words, pcm, rate):
        """{chunk speaker_id: stable voice id}. Each voice takes one chunk speaker at most: long turns first."""
        clips = speaker_audio(words, pcm, rate)
        vecs = {}
        for s, c in clips.items():
            try:
                vecs[s] = list(self.embedder.embed(c, rate))
            except Exception as e:  # noqa: BLE001 - a clip the model can't take keeps its chunk number
                print(f"could not embed {s}: {e}")
        long = {s for s, c in clips.items() if len(c) >= MIN_SECONDS * rate * 2}
        pairs = sorted(((s in long, cosine(v, known[0]), s, vid) for s, v in vecs.items()
                        for vid, known in self.voices.items()), reverse=True)
        out = {}
        for _, sim, s, vid in pairs:
            if sim >= self.threshold and s not in out and vid not in out.values():
                out[s] = vid
                if s in long:
                    self._update(vid, vecs[s])
        known = list(self.voices)
        for s in sorted(vecs, key=lambda s: (s not in long, s)):
            if s in out:
                continue
            free = [vid for vid in known if vid not in out.values()]
            if s in long or not free:  # ElevenLabs split them within the chunk: never merge two chunk speakers
                out[s] = self._add(vecs[s], int(s in long))
            else:  # a short "yeah" goes to the nearest free voice rather than starting a new person
                out[s] = max(free, key=lambda vid: cosine(vecs[s], self.voices[vid][0]))
        return out


class EcapaEmbedder:
    """SpeechBrain ECAPA-TDNN (VoxCeleb): ~80 MB, CPU-friendly, 192-d embeddings of 16 kHz audio."""

    def __init__(self):
        import numpy as np
        import torch
        from speechbrain.inference.speaker import EncoderClassifier
        from speechbrain.utils.fetching import LocalStrategy
        self.np, self.torch = np, torch
        save = os.path.join(os.path.expanduser("~"), ".cache", "overhear", "spkrec-ecapa-voxceleb")
        self.model = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb", savedir=save,
                                                    run_opts={"device": "cpu"}, local_strategy=LocalStrategy.COPY)

    def embed(self, pcm, sample_rate):
        wav = self.np.frombuffer(pcm, dtype=self.np.int16).astype(self.np.float32) / 32768.0
        with self.torch.no_grad():
            return self.model.encode_batch(self.torch.from_numpy(wav).unsqueeze(0)).squeeze().tolist()


def load_bank(default=0.75):
    """A SpeakerBank with the real model, or None (speaker numbers as ElevenLabs gives them) when it isn't installed."""
    try:
        return SpeakerBank(EcapaEmbedder(), default=default)
    except Exception as e:  # noqa: BLE001 - missing package or model download failed: keep today's behaviour
        print(f"Stable speakers off ({e.__class__.__name__}: {e}). "
              "pip install -r voice/requirements-speakers.txt to keep voices apart across chunks.")
        return None
