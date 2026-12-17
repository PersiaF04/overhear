"""One shared mic -> one Overhear participant per voice, via ElevenLabs speech-to-text diarization.

Run: voice/.venv/Scripts/python voice/shared_mic.py --room ABCDE [--server http://localhost:8787]
Streams the mic to ElevenLabs realtime speech-to-text (stream_stt.py): each line arrives after a short pause.
--batch: the old path, ~12 s chunks to POST /v1/speech-to-text with diarize=true. Either way speakers.py matches
each segment's voices to the session's known voices (#104) when its model is installed and the host has turned voice
matching on (#163); otherwise speakers are only separated, as ElevenLabs numbers them, and no voice embeddings are kept.
--stt local (or OVERHEAR_STT=local): no ElevenLabs. local_stt.py cuts the mic at pauses and transcribes on this laptop;
each utterance is one voice, matched like a --batch speaker. It never runs without telling speakers apart: it needs
voice/requirements-speakers.txt and the host's voice matching on, and pauses (posts nothing) while matching is off.
--call (#216): also records this computer's sound output, so a Zoom, Discord or Meet call's remote voices are heard too
(call_audio.py). Tell the callers first: docs/privacy.md.
"""
import argparse
import importlib.util
import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request
import uuid

from call_audio import open_input
from echo import is_echo, spoken_texts
from local_stt import THRESHOLD, Utterances, load, words
from speakers import load_bank
from stream_stt import Segments, audio_message, realtime_url

STT_URL = "https://api.elevenlabs.io/v1/speech-to-text"
RATE = 16000
ENGINES = ("elevenlabs", "local")


def group_lines(words):
    """ElevenLabs words -> [(speaker_id, text)], one line per run of the same speaker."""
    lines = []
    for w in words:
        if w.get("type") == "audio_event":
            continue
        spk = w.get("speaker_id") or "speaker_0"
        # Same speaker continues the line, unless it ended a sentence: "Helper, ..." must start an utterance.
        if lines and lines[-1][0] == spk and not lines[-1][1].rstrip().endswith((".", "?", "!")):
            lines[-1][1] += w.get("text", "")
        elif w.get("type") == "word":
            lines.append([spk, w.get("text", "")])
    return [(s, " ".join(t.split())) for s, t in lines if t.strip()]


SHARED = "mic"  # lines from a voice that isn't matched across chunks: one "Shared mic" participant
SHARED_NAME = "Shared mic"


def stable_lines(words, pcm, bank, rate=RATE):
    """group_lines with chunk speaker numbers replaced by the session's stable voice ids.
    A batch chunk's speaker numbers mean nothing in the next chunk (speaker_0 may be someone else), so without a match
    (voice matching off, #163, or no model) lines go to SHARED: never to another chunk's speaker, their claim or mute."""
    ids = bank.match(words, pcm, rate) if bank else {}
    return [(ids.get(s, SHARED), text) for s, text in group_lines(words)]


class Matching:
    """#163: the voice bank, only while the room's host has voice matching on. Embeddings stay in memory: they are
    dropped as soon as matching goes off and when the session ends, and never written to disk."""

    def __init__(self, load=load_bank):
        self.load, self.bank, self.loaded = load, None, False

    def bank_for(self, on):
        if not on:
            self.drop()
            return None
        if not self.loaded:  # the model loads the first time it's needed, never while matching is off
            self.bank, self.loaded = self.load(), True
        return self.bank

    def drop(self):
        if self.bank:
            self.bank.forget()


def speaker_name(speaker_id, mapping):
    """Stable 'Speaker N' label: N follows first appearance in this session."""
    return mapping.get(speaker_id) or f"Speaker {len(mapping) + 1}"


class Room:
    """Joins once per speaker and posts that speaker's lines as utterances."""

    def __init__(self, server, room):
        self.base = f"{server.rstrip('/')}/api/rooms/{room}"
        self.names = {}  # speaker_id -> "Speaker N"
        self.ids = {}  # speaker_id -> participant id
        self.keys = {}  # participant id -> join key, sent with each of their lines (#54)
        self.pending = {}  # speaker_id -> participant id joined but not yet consented (#119); retried on their next line

    def _post(self, path, body):
        headers = {"content-type": "application/json"}
        if self.keys.get(body.get("participantId")):
            headers["x-overhear-key"] = self.keys[body["participantId"]]
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST", headers=headers)
        # bandit B310 reviewed (#234): the room server URL the operator passed.
        with urllib.request.urlopen(req, timeout=15) as r:  # nosec B310
            raw = r.read()
            return json.loads(raw) if raw else None

    def participant(self, speaker_id):
        if speaker_id in self.ids:
            return self.ids[speaker_id]
        if speaker_id not in self.pending:
            name = SHARED_NAME if speaker_id == SHARED else speaker_name(speaker_id, {k: v for k, v in self.names.items() if k != SHARED})
            joined = self._post("/join", {"name": name, "kind": "shared-mic-speaker"})  # a voice, not a person (#104)
            self.names[speaker_id] = name
            self.keys[joined["id"]] = joined.get("key")
            self.pending[speaker_id] = joined["id"]
        pid = self.pending[speaker_id]
        # #119: whoever runs the shared mic accepts for the voices it adds (docs/privacy.md); 404 = an older server.
        # If this fails, the speaker stays pending (same participant, no second join) and is retried on its next line.
        try:
            self._post("/consent", {"participantId": pid})
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
        self.ids[speaker_id] = self.pending.pop(speaker_id)
        return pid

    def alias(self, old, new):
        """ElevenLabs merged speaker old into new: if only old has joined, new keeps its participant (claims, mutes)."""
        if old in self.ids and new not in self.ids:
            self.ids[new], self.names[new] = self.ids[old], self.names[old]

    def state(self):
        """The room's RoomState, or None if it can't be read."""
        try:
            # bandit B310 reviewed (#234): the room server URL the operator passed.
            with urllib.request.urlopen(self.base, timeout=10) as r:  # nosec B310
                return json.loads(r.read())
        except (urllib.error.URLError, OSError, ValueError):
            return None

    def matching(self):
        """#163: True only while the host has voice matching on; off (the default) when the room can't be read."""
        return bool((self.state() or {}).get("voiceMatching"))

    def recent_speech(self):
        """What the room may have said out loud lately (echo guard, #104); [] if the room can't be read."""
        state = self.state()
        return spoken_texts(state, time.time() * 1000, set(self.ids.values())) if state else []

    def post_lines(self, lines):
        spoken = self.recent_speech() if lines else []
        for spk, text in lines:
            if is_echo(text, spoken):
                print(f"(dropped echo) {text}")
                continue
            try:
                self._post("/utterances", {"participantId": self.participant(spk), "text": text})
                print(f"{self.names[spk]}: {text}")
            except (urllib.error.URLError, OSError, KeyError) as e:
                print(f"could not post line: {e}")


def transcribe(pcm, key):
    """POST one chunk of 16 kHz mono int16 PCM to ElevenLabs batch STT with diarize=true; returns words."""
    boundary = uuid.uuid4().hex
    fields = {"model_id": "scribe_v2", "diarize": "true", "file_format": "pcm_s16le_16"}
    body = b"".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
                    for k, v in fields.items())
    body += (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunk.pcm"\r\n'
             "Content-Type: application/octet-stream\r\n\r\n").encode() + pcm + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(STT_URL, data=body, method="POST", headers={
        "xi-api-key": key, "content-type": f"multipart/form-data; boundary={boundary}"})
    # bandit B310 reviewed (#234): fixed https STT_URL (ElevenLabs).
    with urllib.request.urlopen(req, timeout=60) as r:  # nosec B310
        return json.loads(r.read()).get("words", [])


def stream(connect, key, room, read, wait=3.0):
    """Realtime path (#104): sends the mic as it comes (read() -> PCM bytes) and posts each finished segment's lines.
    Returns True when stopped with Ctrl+C, False if ElevenLabs closed the connection (its error is printed).
    Realtime speaker ids already hold for the whole session, so the voice bank (batch only) isn't used: it would hand
    a short reply from a new voice to someone already in the room. Its ids get an "rt:" prefix so a later fallback to
    batch, whose speaker_N restart every chunk, never lands on a realtime voice's participant."""
    seg, lock = Segments(RATE), threading.Lock()
    with connect(realtime_url(RATE), additional_headers={"xi-api-key": key}) as ws:
        def receive():
            for raw in ws:  # ends when the socket closes
                msg = json.loads(raw)
                with lock:
                    got = seg.handle(msg)
                if msg.get("message_type") == "speakers_merged":
                    room.alias(f"rt:{msg.get('from_speaker_id')}", f"rt:{seg.speaker(msg.get('to_speaker_id'))}")
                if got and got[0]:
                    room.post_lines([(f"rt:{s}", text) for s, text in group_lines(got[0])])

        t = threading.Thread(target=receive, daemon=True)
        t.start()
        try:
            while t.is_alive():
                pcm = read()
                with lock:
                    seg.add_audio(pcm)
                ws.send(audio_message(pcm, RATE))
        except KeyboardInterrupt:
            print("Stopping: finishing the last line...")
            try:
                ws.send(json.dumps({"message_type": "input_audio_chunk", "audio_base_64": "", "commit": True, "sample_rate": RATE}))
                t.join(wait)
            except Exception:  # noqa: BLE001 - already closed: nothing left to finish, but still a stop, not a fallback
                pass
            return True
        except Exception as e:  # noqa: BLE001 - the socket closed under us (websockets.ConnectionClosed)
            print(f"realtime speech-to-text stopped: {e}")
    return False


PAUSED = ("Local speech-to-text is paused: it can't tell speakers apart while the host has voice matching off "
          "(or the speaker model didn't load). Turn voice matching on in the room, or run with --stt elevenlabs.")


def listen_local(read, room, matching, vad, stt):
    """--stt local (#232): utterances are transcribed off the capture thread, so the mic is never left unread, and
    posted like a --batch chunk. Ctrl+C posts the utterance in progress, then returns. Without a voice bank (voice
    matching off, or no speaker model) nothing is transcribed or posted: one undivided "Shared mic" isn't good enough."""
    cut, said = Utterances(vad, RATE), queue.Queue()
    paused = [False]

    def worker():
        while (pcm := said.get()) is not None:
            try:
                bank = matching.bank_for(room.matching())
                if bank is None:
                    if not paused[0]:
                        print(PAUSED)
                    paused[0] = True
                    continue
                if paused[0]:
                    print("Voice matching is on: local speech-to-text resumed.")
                paused[0] = False
                room.post_lines(stable_lines(words(stt.text(pcm), pcm, RATE), pcm, bank))
            except Exception as e:  # noqa: BLE001 - one bad utterance must not stop the mic
                print(f"transcription failed: {e}")

    t = threading.Thread(target=worker, daemon=True)
    t.start()
    try:
        while True:
            for pcm in cut.add(read()):
                if said.qsize() < 5:  # bounded, as --batch: if the model falls behind, drop rather than lag forever
                    said.put(pcm)
                else:
                    print("transcription is behind: dropped a line")
    except KeyboardInterrupt:
        print("Stopping: transcribing the last line...")
    for pcm in cut.flush():
        said.put(pcm)
    said.put(None)
    t.join()


def engine(choice=None):
    """--stt, else OVERHEAR_STT, else elevenlabs (today's path)."""
    name = choice or os.environ.get("OVERHEAR_STT") or "elevenlabs"
    if name not in ENGINES:
        raise SystemExit(f"OVERHEAR_STT must be one of {', '.join(ENGINES)}, not {name!r}")
    return name


def heard(call):
    return "the default mic" + ("" if call is None else " and the sound output")


def needs_speakers(find=importlib.util.find_spec):
    """--stt local only runs where it can tell speakers apart: the speaker model must be installed."""
    if find("speechbrain") is None:
        raise SystemExit("--stt local needs the speaker model to tell voices apart: "
                         "pip install -r voice/requirements-speakers.txt (or use --stt elevenlabs).")


def run_local(args):
    needs_speakers()
    vad, stt = load(args.stt_model)
    room, matching = Room(args.server, args.room), Matching(lambda: load_bank(THRESHOLD))
    print(f"Listening on {heard(args.call)} for room {args.room} (local speech-to-text). Ctrl+C to stop.")
    with open_input(args.call) as read:
        listen_local(lambda: read(4096), room, matching, vad, stt)
    matching.drop()  # #163: no voice embeddings outlive the session
    print("Stopped.")


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--room", required=True)
    ap.add_argument("--server", default="http://localhost:8787")
    ap.add_argument("--batch", action="store_true", help="the old ~12 s chunks instead of realtime streaming")
    ap.add_argument("--chunk", type=float, default=12.0, help="with --batch: seconds of audio per request")
    ap.add_argument("--stt", choices=ENGINES, help="speech-to-text (default OVERHEAR_STT, else elevenlabs); "
                    "local runs on this laptop (install: see voice/requirements-local.txt)")
    ap.add_argument("--stt-model", help="with --stt local: a faster-whisper model "
                    "(default small.en on a CPU, distil-large-v3 on a CUDA GPU)")
    ap.add_argument("--call", "--loopback", nargs="?", const="", metavar="DEVICE", help="also record this computer's "
                    "sound output (a Zoom, Discord or Meet call), or the named device; install voice/requirements-call.txt")
    return ap.parse_args(argv)


def main():
    args = parse_args()
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
    if engine(args.stt) == "local":
        return run_local(args)
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise SystemExit("Set ELEVENLABS_API_KEY in voice/.env")
    import numpy as np

    room = Room(args.server, args.room)
    if not args.batch:
        try:
            from websockets.sync.client import connect
        except ImportError:
            print("Realtime needs the websockets package (pip install -r voice/requirements.txt); using ~12 s chunks.")
        else:
            print(f"Listening on {heard(args.call)} for room {args.room} (realtime). Ctrl+C to stop.")
            try:
                with open_input(args.call) as read:
                    stopped = stream(connect, key, room, lambda: read(RATE // 4))
            except Exception as e:  # noqa: BLE001 - e.g. a refused key or no network: the batch path still works
                print(f"could not open realtime speech-to-text: {e}")
                stopped = False
            if stopped:
                print("Stopped.")
                return
            print("Realtime is unavailable; using ~12 s chunks.")
    matching = Matching()
    frames = int(RATE * args.chunk)
    chunks = queue.Queue()

    def worker():  # transcribe off the capture thread so the mic is never left unread
        while (audio := chunks.get()) is not None:
            if np.abs(audio).max() < 300:  # near silence: skip the request
                continue
            try:
                pcm = audio.tobytes()
                words = transcribe(pcm, key)
                room.post_lines(stable_lines(words, pcm, matching.bank_for(room.matching())))
            except (urllib.error.URLError, OSError, ValueError) as e:
                print(f"transcription failed: {e}")

    t = threading.Thread(target=worker, daemon=True)
    t.start()
    buf = []
    print(f"Listening on {heard(args.call)} for room {args.room}. Ctrl+C to stop.")
    try:
        with open_input(args.call) as read:
            while True:
                buf.append(np.frombuffer(read(RATE // 2), dtype=np.int16))
                if sum(len(b) for b in buf) >= frames:
                    if chunks.qsize() < 3:  # bounded: if ElevenLabs falls behind, drop rather than lag forever
                        chunks.put(np.concatenate(buf))
                    else:
                        print("transcription is behind: dropped a chunk")
                    buf = []
    except KeyboardInterrupt:
        print("Stopping: sending the last chunk...")
    if sum(len(b) for b in buf) >= RATE // 5:  # ElevenLabs needs at least 100 ms
        chunks.put(np.concatenate(buf))
    chunks.put(None)
    t.join()
    matching.drop()  # #163: the session is over: no voice embeddings outlive it
    print("Stopped.")

if __name__ == "__main__":
    main()
