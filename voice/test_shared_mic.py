import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from shared_mic import Room, group_lines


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

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        FakeServer.calls.append((self.path, body))
        FakeServer.keys.append(self.headers.get("x-overhear-key"))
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
            ("/api/rooms/ABCDE/join", {"name": "Speaker 1"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p1"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p1", "text": "one"}),
            ("/api/rooms/ABCDE/join", {"name": "Speaker 2"}),
            ("/api/rooms/ABCDE/consent", {"participantId": "p4"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p4", "text": "two"}),
            ("/api/rooms/ABCDE/utterances", {"participantId": "p1", "text": "three"}),
        ])
        self.assertEqual(FakeServer.keys, [None, "k1", "k1", None, "k4", "k4", "k1"])


if __name__ == "__main__":
    unittest.main()
