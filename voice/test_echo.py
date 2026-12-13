import json
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from echo import is_echo, spoken_texts
from shared_mic import Room

NOW = 1_000_000
STATE = {
    "agents": [{"id": "a1", "name": "Sketcher", "state": "idle"}],
    "proposals": [{"agentId": "a1", "kind": "diagram", "title": "Login flow", "status": "pending", "createdAt": NOW},
                  {"agentId": "a1", "kind": "diagram", "title": "Old map", "status": "pending", "createdAt": 0},
                  {"agentId": "a1", "kind": "chart", "title": "Sales chart", "status": "approved", "createdAt": 0}],
    "notes": [{"kind": "flag", "text": "Two people want different databases.", "at": NOW - 5_000}],
    "transcript": [
        {"speakerId": "r1", "text": "Research: Pinecone - free tier - pinecone.io", "at": NOW - 10_000},
        {"speakerId": "r1", "text": "An old line from ten minutes ago about pricing.", "at": NOW - 600_000},
        {"speakerId": "me", "text": "Let's use Postgres for everything here.", "at": NOW - 1_000},
    ],
}


class EchoTest(unittest.TestCase):
    def setUp(self):
        self.spoken = spoken_texts(STATE, NOW, own_ids={"me"})

    def test_overhears_own_spoken_lines_are_echoes(self):
        self.assertTrue(is_echo("Sketcher has a diagram ready, login flow. Approve it on screen.", self.spoken))
        self.assertTrue(is_echo("Heads up, two people want different databases.", self.spoken))
        self.assertTrue(is_echo("research pinecone free tier pinecone io", self.spoken))
        self.assertTrue(is_echo("approve it on screen", self.spoken))  # chunk cut mid-sentence
        self.assertTrue(is_echo("Approved.", self.spoken))  # group_lines splits at sentence ends
        self.assertTrue(is_echo("Sales chart is on the canvas.", self.spoken))

    def test_people_and_old_lines_are_not_echoes(self):
        self.assertFalse(is_echo("I think the login flow needs a reset step.", self.spoken))
        self.assertFalse(is_echo("An old line from ten minutes ago about pricing.", self.spoken))
        self.assertFalse(is_echo("Let's use Postgres for everything here.", self.spoken))  # our own speaker
        self.assertFalse(is_echo("...", self.spoken))
        self.assertFalse(is_echo("Our build failed.", self.spoken))  # no build in this room
        old = {"proposals": [p for p in STATE["proposals"] if p["title"] == "Old map"]}
        self.assertFalse(is_echo("The helper has a diagram ready: Old map.", spoken_texts(old, NOW)))  # said long ago
        self.assertFalse(is_echo("Yes.", spoken_texts({"transcript": [
            {"speakerId": "r1", "text": "Yes. Pinecone has a free tier.", "at": NOW}]}, NOW)))


class FakeRoom(BaseHTTPRequestHandler):
    posts = []

    def _send(self, out):
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        now = time.time() * 1000
        self._send({"transcript": [{"speakerId": "r1", "text": "Your build is queued behind one other.", "at": now}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        FakeRoom.posts.append(body)
        self._send({"id": "p1", "key": "k1"} if self.path.endswith("/join") else {})

    def log_message(self, *a):
        pass


class RoomEchoTest(unittest.TestCase):
    def test_echo_of_a_recent_room_line_is_not_posted(self):
        srv = HTTPServer(("127.0.0.1", 0), FakeRoom)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            Room(f"http://127.0.0.1:{srv.server_port}", "ABCDE").post_lines(
                [("voice_1", "Your build is queued behind one other."), ("voice_1", "Great, thanks.")])
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual([p.get("text") for p in FakeRoom.posts], [None, None, "Great, thanks."])  # join, consent (#119), the line


if __name__ == "__main__":
    unittest.main()
