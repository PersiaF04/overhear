import contextlib
import json
import os
import threading
import time
import unittest
from array import array
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace
from unittest import mock

import shared_mic
from call_audio import Backlog, capture, loopback, mix, open_input, to_pcm16
from shared_mic import Matching, Room, engine, group_lines, heard, listen_local, needs_speakers, parse_args, stream
from test_local_stt import FakeVad, frames


def w(text, spk, kind="word"):
    return {"text": text, "type": kind, "speaker_id": spk}


class GroupLinesTest(unittest.TestCase):
    def test_runs_of_one_speaker_become_one_line(self):
        words = [w("Hi", "speaker_0"), w(" ", "speaker_0", "spacing"), w("there", "speaker_0"),
                 w(" ", "speaker_0", "spacing"), w("(laughs)", "speaker_1", "audio_event"),
                 w("Hello", "speaker_1"), w(" ", "speaker_1", "spacing"), w("back", "speaker_1"),
                 w("Bye", "speaker_0")]
        self.assertEqual(group_lines(words), [("speaker_0", "Hi there"), ("speaker_1", "Hello back"),
                                              ("speaker_0", "Bye")])

    def test_sentence_end_starts_a_new_line(self):
        words = [w("Nice.", "speaker_0"), w(" ", "speaker_0", "spacing"), w("Helper,", "speaker_0"),
                 w(" ", "speaker_0", "spacing"), w("go", "speaker_0")]
        self.assertEqual(group_lines(words), [("speaker_0", "Nice."), ("speaker_0", "Helper, go")])

    def test_empty(self):
        self.assertEqual(group_lines([]), [])


class FakeServer(BaseHTTPRequestHandler):
    calls = []
    keys = []
    fail_consent = 0  # how many consent posts answer 503 first

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        FakeServer.calls.append((self.path, body))
        FakeServer.keys.append(self.headers.get("x-overhear-key"))
        if self.path.endswith("/consent") and FakeServer.fail_consent:
            FakeServer.fail_consent -= 1
            self.send_response(503)
            self.send_header("content-length", "0")
            self.end_headers()
            return
        n = len(FakeServer.calls)
        out = {"id": f"p{n}", "key": f"k{n}", "name": body.get("name")} if self.path.endswith("/join") else {}
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class RoomTest(unittest.TestCase):
    def test_failed_consent_is_retried_on_the_next_line_without_joining_again(self):  # Devin Review #131
        FakeServer.calls, FakeServer.keys, FakeServer.fail_consent = [], [], 1
        srv = HTTPServer(("127.0.0.1", 0), FakeServer)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            room = Room(f"http://127.0.0.1:{srv.server_port}", "ABCDE")
            room.post_lines([("speaker_0", "one")])  # consent 503: the line isn't posted
            room.alias("speaker_0", "speaker_5")  # a merge while pending must not crash
            room.post_lines([("speaker_0", "two")])
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual([p.rsplit("/", 1)[1] for p, _ in FakeServer.calls], ["join", "consent", "consent", "utterances"])
        self.assertEqual(FakeServer.calls[-1][1], {"participantId": "p1", "text": "two"})

    def test_each_speaker_joins_once_and_posts_lines(self):
        srv = HTTPServer(("127.0.0.1", 0), FakeServer)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            room = Room(f"http://127.0.0.1:{srv.server_port}", "ABCDE")
            room.post_lines([("speaker_0", "one"), ("speaker_1", "two"), ("speaker_0", "three")])
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual(FakeServer.calls, [
            ("/api/rooms/ABCDE/join", {"name": "Speaker 1", "kind": "shared-mic-speaker"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p1"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p1", "text": "one"}),
            ("/api/rooms/ABCDE/join", {"name": "Speaker 2", "kind": "shared-mic-speaker"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p4"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p4", "text": "two"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p1", "text": "three"}),
        ])
        self.assertEqual(FakeServer.keys, [None, "k1", "k1", None, "k4", "k4", "k1"])

    def test_shared_mic_lines_join_once_as_shared_mic(self):  # Devin Review #183
        FakeServer.calls, FakeServer.keys = [], []
        srv = HTTPServer(("127.0.0.1", 0), FakeServer)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            room = Room(f"http://127.0.0.1:{srv.server_port}", "ABCDE")
            room.post_lines([("mic", "one"), ("voice_1", "two"), ("mic", "three")])
        finally:
            srv.shutdown()
            srv.server_close()
        joins = [b["name"] for path, b in FakeServer.calls if path.endswith("/join")]
        self.assertEqual(joins, ["Shared mic", "Speaker 1"])

    def test_voice_matching_is_off_unless_the_room_says_on(self):  # #163
        room = Room("http://127.0.0.1:1", "ABCDE")
        self.assertFalse(room.matching())  # unreachable: off
        for state, want in [({"voiceMatching": True}, True), ({"voiceMatching": False}, False), ({}, False)]:
            room.state = lambda s=state: s
            self.assertEqual(room.matching(), want)


class FakeSocket:
    """Stands in for the ElevenLabs realtime WebSocket: replays canned messages, records what was sent."""

    def __init__(self, messages, stay_open=True):
        self.messages, self.sent, self.url, self.headers = messages, [], None, None
        self.closed = threading.Event()
        if not stay_open:
            self.closed.set()

    def connect(self, url, additional_headers):
        self.url, self.headers = url, additional_headers
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __iter__(self):
        yield from (json.dumps(m) for m in self.messages)
        self.closed.wait(2)  # like a live socket: open until the final commit

    def send(self, data):
        self.sent.append(json.loads(data))
        if self.sent[-1]["commit"]:
            self.closed.set()


class StreamTest(unittest.TestCase):
    def test_streams_audio_and_posts_each_diarized_segment(self):
        words = [{"text": "Hi", "type": "word", "speaker_id": "speaker_0", "start": 0.0, "end": 0.1}]
        ws = FakeSocket([{"message_type": "partial_transcript", "text": "H"},
                         {"message_type": "speakers_merged", "from_speaker_id": "speaker_1", "to_speaker_id": "speaker_0"},
                         {"message_type": "diarized_transcript", "segment_index": 0, "text": "Hi", "words": words}])
        posted, reads = [], iter([b"\x00\x00" * 4000, b"\x00\x00" * 4000])

        class FakeRoom:
            def post_lines(self, lines):
                posted.append(lines)

            def alias(self, old, new):
                posted.append(("alias", old, new))

        def read():
            chunk = next(reads, None)
            if chunk is None:
                raise KeyboardInterrupt
            return chunk

        self.assertTrue(stream(ws.connect, "secret", FakeRoom(), read, wait=2))
        self.assertEqual(ws.headers, {"xi-api-key": "secret"})
        self.assertIn("scribe_v3_live", ws.url)
        self.assertEqual([m["commit"] for m in ws.sent], [False, False, True])
        self.assertEqual(posted, [("alias", "rt:speaker_1", "rt:speaker_0"), [("rt:speaker_0", "Hi")]])

    def test_closed_socket_returns_false_for_the_batch_fallback(self):
        ws = FakeSocket([{"message_type": "invalid_request", "error": "bad model"}], stay_open=False)

        def read():
            time.sleep(0.05)
            return b"\x00\x00"

        self.assertFalse(stream(ws.connect, "k", None, read, wait=1))

    def test_ctrl_c_on_a_closed_socket_is_still_a_stop(self):  # Devin Review #154: it reopened the mic for batch
        ws = FakeSocket([])
        sends = ws.send

        def send(data):
            if json.loads(data)["commit"]:
                raise OSError("socket closed")
            sends(data)

        ws.send = send

        def read():
            raise KeyboardInterrupt

        self.assertTrue(stream(ws.connect, "k", None, read, wait=1))
        ws.closed.set()

    def test_main_does_not_shadow_stream(self):  # Devin Review #146: a local named stream broke the realtime call
        self.assertNotIn("stream", shared_mic.main.__code__.co_varnames)

    def test_merged_speaker_keeps_its_participant(self):
        room = Room("http://127.0.0.1:1", "ABCDE")
        room.ids, room.names = {"speaker_1": "p1"}, {"speaker_1": "Speaker 1"}
        room.alias("speaker_1", "speaker_0")
        self.assertEqual((room.ids["speaker_0"], room.names["speaker_0"]), ("p1", "Speaker 1"))
        room.ids["speaker_2"] = "p2"
        room.alias("speaker_2", "speaker_0")  # both joined already: speaker_0 keeps its own
        self.assertEqual(room.ids["speaker_0"], "p1")


class LocalTest(unittest.TestCase):  # #232
    def run_local(self, audio, voices, texts):
        posted, reads = [], iter(audio)

        class FakeRoom:
            def matching(self):
                return voices

            def post_lines(self, lines):
                posted.append(lines)

        def read():
            chunk = next(reads, None)
            if chunk is None:
                raise KeyboardInterrupt
            return chunk

        stt = mock.Mock(text=mock.Mock(side_effect=texts))
        bank = mock.Mock(match=lambda words, pcm, rate: {"speaker_0": f"voice_{len(pcm)}"})
        listen_local(read, FakeRoom(), Matching(lambda: bank), FakeVad(), stt)
        return posted

    def test_each_utterance_posts_its_lines_and_ctrl_c_keeps_the_last(self):
        audio = [frames(30, 7) + frames(19), frames(10, 7)]  # a pause, then speech cut short by Ctrl+C
        posted = self.run_local(audio, True, ["Nice. Helper, draw it.", "Bye."])
        self.assertEqual([[t for _, t in lines] for lines in posted], [["Nice.", "Helper, draw it."], ["Bye."]])

    def test_voice_matching_off_posts_nothing_and_transcribes_nothing(self):
        posted, stt = [], mock.Mock(text=mock.Mock(return_value="Hello."))
        reads = iter([frames(30, 7) + frames(19)])

        class FakeRoom:
            def matching(self):
                return False

            def post_lines(self, lines):
                posted.append(lines)

        def read():
            chunk = next(reads, None)
            if chunk is None:
                raise KeyboardInterrupt
            return chunk

        listen_local(read, FakeRoom(), Matching(lambda: mock.Mock()), FakeVad(), stt)
        self.assertEqual((posted, stt.text.call_count), ([], 0))

    def test_local_refuses_to_start_without_the_speaker_model(self):
        with self.assertRaises(SystemExit):
            needs_speakers(lambda name: None)
        needs_speakers(lambda name: object())

    def test_voice_matching_on_gives_each_utterance_its_voice(self):
        posted = self.run_local([frames(30, 7) + frames(19)], True, ["Hello."])
        self.assertEqual(posted, [[(f"voice_{49 * 1024}", "Hello.")]])

    def test_a_failed_utterance_does_not_stop_the_mic(self):
        posted = self.run_local([frames(30, 7) + frames(19), frames(30, 7) + frames(19)], True,
                                [RuntimeError("model"), "Still here."])
        self.assertEqual([[t for _, t in lines] for lines in posted], [["Still here."]])

    def test_engine_is_the_flag_then_overhear_stt_then_elevenlabs(self):
        with mock.patch.dict(os.environ, {"OVERHEAR_STT": ""}):
            self.assertEqual(engine(), "elevenlabs")
        with mock.patch.dict(os.environ, {"OVERHEAR_STT": "local"}):
            self.assertEqual((engine(), engine("elevenlabs")), ("local", "elevenlabs"))
        with mock.patch.dict(os.environ, {"OVERHEAR_STT": "whisper"}), self.assertRaises(SystemExit):
            engine()


def pcm(*samples):
    return array("h", samples).tobytes()


class Frames(list):  # what soundcard's record() returns, as far as capture() uses it
    def ravel(self):
        return self

    def tolist(self):
        return list(self)


class FakeSoundcard:
    """The sound output: one 0.1 s block at half scale, then silence; got is set once that block is in the backlog."""

    def __init__(self):
        self.got, self.asked, self.opened, self.blocks = threading.Event(), None, None, 0

    def default_speaker(self):
        return SimpleNamespace(name="Speakers (Realtek)")

    def get_microphone(self, name, include_loopback):
        if name == "nothing":
            raise IndexError("no device")
        self.asked = (name, include_loopback)
        return self

    @contextlib.contextmanager
    def recorder(self, samplerate, channels):
        self.opened = (samplerate, channels)
        yield self

    def record(self, n):
        self.blocks += 1
        if self.blocks > 1:
            self.got.set()
            time.sleep(0.05)
        return Frames([0.5 if self.blocks == 1 else 0.0] * n)


class FakeSounddevice:
    def InputStream(self, samplerate, channels, dtype):
        mic = mock.Mock()
        mic.read = lambda n: (mock.Mock(tobytes=lambda: pcm(*[100] * n)), False)
        return contextlib.nullcontext(mic)


class CallAudioTest(unittest.TestCase):  # #216
    def test_mix_sums_clips_and_takes_the_mic_length(self):
        self.assertEqual(mix(pcm(1000, -1000, 30000, -30000), pcm(5, 5, 5000, -5000)), pcm(1005, -995, 32767, -32768))
        self.assertEqual(mix(pcm(1, 2, 3), pcm(10)), pcm(11, 2, 3))  # missing call audio is silence
        self.assertEqual(mix(pcm(1), pcm(10, 20, 30)), pcm(11))

    def test_to_pcm16_scales_and_clips(self):
        self.assertEqual(to_pcm16([0.0, 0.5, -1.0, 1.5, -1.5]), pcm(0, 16384, -32767, 32767, -32768))

    def test_backlog_pads_with_silence_and_drops_the_oldest_past_its_cap(self):
        b = Backlog(seconds=2 / 16000)  # room for 2 samples
        b.add(pcm(1, 2, 3))
        self.assertEqual(b.take(6), pcm(2, 3, 0))
        self.assertEqual(b.take(2), pcm(0))

    def test_without_call_the_mic_is_read_as_before(self):
        with open_input(None, sd=FakeSounddevice(), sc=None) as read:
            self.assertEqual(read(2), pcm(100, 100))

    def test_call_mixes_the_default_output_into_the_mic(self):
        sc = FakeSoundcard()
        with open_input("", sd=FakeSounddevice(), sc=sc) as read:
            self.assertTrue(sc.got.wait(2))
            self.assertEqual(read(2), pcm(16484, 16484))
        self.assertEqual((sc.asked, sc.opened), (("Speakers (Realtek)", True), (16000, 1)))

    def test_a_named_device_and_a_missing_one(self):
        sc = FakeSoundcard()
        loopback("BlackHole", sc)
        self.assertEqual(sc.asked, ("BlackHole", True))
        with self.assertRaises(SystemExit):
            loopback("nothing", sc)
        with self.assertRaises(SystemExit):  # no loopback on a Mac: it must be named, never guessed
            loopback("", sc, platform="darwin")

    def test_call_flag_is_off_by_default_and_may_name_a_device(self):
        calls = [parse_args(["--room", "A"] + extra).call for extra in ([], ["--call"], ["--loopback", "BlackHole"])]
        self.assertEqual(calls, [None, "", "BlackHole"])
        self.assertEqual((heard(None), heard("")), ("the default mic", "the default mic and the sound output"))

    def test_a_failed_capture_ends_quietly(self):
        recorder = mock.Mock(record=mock.Mock(side_effect=RuntimeError("unplugged")))
        with mock.patch("builtins.print") as out:
            capture(recorder, Backlog(), threading.Event())
        out.assert_called_once_with("call audio stopped: unplugged")


if __name__ == "__main__":
    unittest.main()
