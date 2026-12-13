import json
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

import shared_mic
from shared_mic import Room, group_lines, stream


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
    fail_consent = 0  # how many consent calls to refuse with 500

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        FakeServer.calls.append((self.path, body))
        FakeServer.keys.append(self.headers.get("x-overhear-key"))
        n = len(FakeServer.calls)
        if self.path.endswith("/consent") and FakeServer.fail_consent:
            FakeServer.fail_consent -= 1
            self.send_response(500)
            self.send_header("content-length", "0")
            self.end_headers()
            return
        out = {"id": f"p{n}", "key": f"k{n}", "name": body.get("name")} if self.path.endswith("/join") else {}
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class RoomTest(unittest.TestCase):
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

    def test_failed_consent_is_retried_on_the_next_line_without_rejoining(self):
        FakeServer.calls, FakeServer.keys, FakeServer.fail_consent = [], [], 1
        srv = HTTPServer(("127.0.0.1", 0), FakeServer)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            room = Room(f"http://127.0.0.1:{srv.server_port}", "ABCDE")
            room.post_lines([("speaker_0", "lost"), ("speaker_0", "kept"), ("speaker_1", "other")])
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual(FakeServer.calls, [
            ("/api/rooms/ABCDE/join", {"name": "Speaker 1", "kind": "shared-mic-speaker"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p1"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p1"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p1", "text": "kept"}),
            ("/api/rooms/ABCDE/join", {"name": "Speaker 2", "kind": "shared-mic-speaker"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p5"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p5", "text": "other"}),
        ])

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


if __name__ == "__main__":
    unittest.main()
