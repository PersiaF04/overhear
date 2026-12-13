"""Tool tests against a fake Overhear server. Run: python -m unittest discover voice"""
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import overhear_voice as ov  # noqa: E402
import service_stub  # noqa: E402

STATE = {"hostId": "ana", "notes": [{"kind": "idea"}, {"kind": "flag"}],
         "proposals": [{"id": "p1", "title": "Login screen", "status": "pending"},
                       {"id": "p2", "title": "Old", "status": "approved"},
                       {"id": "p3", "title": "Signup screen", "status": "pending"}],
         "build": {"status": "idle"}}


class Fake(BaseHTTPRequestHandler):
    posts = []
    no_consent = False

    def log_message(self, *a):
        pass

    def reply(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.reply(200, STATE)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        Fake.posts.append((self.path, body))
        if self.path.endswith("/join"):
            return self.reply(200, {"id": "voice-1", "name": body["name"]})
        if self.path.endswith("/consent") and Fake.no_consent:
            return self.reply(404, {"error": "not found"})
        if self.path.endswith("/build"):
            return self.reply(403, {"error": "only the host can build"})
        if self.path.endswith("/vote"):
            return self.reply(200, {"id": "p1", "status": "pending"})
        self.reply(200, {"ok": True})


class ToolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        Fake.posts.clear()
        self.room = ov.Overhear(f"http://127.0.0.1:{self.srv.server_port}", "ABCDE")
        self.room.join()
        self.tools = ov.make_tools(self.room, ov.Tasks(self.room, {}), {})

    def test_join_as_voice_agent(self):
        self.assertEqual(Fake.posts[0], ("/api/rooms/ABCDE/join", {"name": "Voice agent"}))
        self.assertEqual(self.room.pid, "voice-1")

    def test_ask_helper_posts_directive(self):
        self.tools["ask_helper"]["function"](instruction="draw a login screen")
        self.assertEqual(Fake.posts[-1], ("/api/rooms/ABCDE/utterances",
                                          {"participantId": "voice-1", "text": "Helper, draw a login screen"}))

    def test_build_refuses_without_confirmation(self):
        out = self.tools["build_and_deploy"]["function"]()
        self.assertFalse(out["ok"])
        self.assertFalse(any(p.endswith("/build") for p, _ in Fake.posts))
        out = self.tools["build_and_deploy"]["function"](confirmed=True)
        self.assertIn("only the host", out["error"])
        self.assertFalse(any(p.endswith("/build") for p, _ in Fake.posts))
        self.room.host_id = "ana"
        self.tools["build_and_deploy"]["function"](confirmed=True)
        self.assertEqual(Fake.posts[-1], ("/api/rooms/ABCDE/build", {"participantId": "ana"}))

    def test_join_accepts_recording_but_does_not_listen(self):
        self.assertEqual(Fake.posts, [("/api/rooms/ABCDE/join", {"name": "Voice agent"}),
                                      ("/api/rooms/ABCDE/consent", {"participantId": "voice-1"})])

    def test_join_works_on_a_server_without_consent(self):
        Fake.no_consent = True
        try:
            ov.Overhear(f"http://127.0.0.1:{self.srv.server_port}", "ABCDE").join()
        finally:
            Fake.no_consent = False

    def test_approve_refuses_ambiguous_title(self):
        out = self.tools["approve"]["function"](proposal_title="screen")
        self.assertFalse(out["ok"])
        self.assertEqual(out["pending"], ["Login screen", "Signup screen"])
        self.assertFalse(any(p.endswith("/vote") for p, _ in Fake.posts))

    def test_room_status_shape(self):
        out = self.tools["room_status"]["function"]()
        self.assertEqual(out, {"ok": True, "notes": 2, "flags": 1, "pending_proposals": ["Login screen", "Signup screen"],
                               "build": {"status": "idle", "url": None}})

    def test_approve_votes_on_matching_title(self):
        out = self.tools["approve"]["function"](proposal_title="login")
        self.assertEqual(Fake.posts[-1], ("/api/rooms/ABCDE/proposals/p1/vote", {"participantId": "voice-1", "vote": "approve"}))
        self.assertEqual(out["status"], "pending")

    def test_stub_dispatches_tool_lines(self):
        convo = service_stub.Conversation("", "", self.tools, "hi")
        self.assertIn("Helper, sketch it", convo.handle('/tool say_to_room {"text": "Helper, sketch it"}'))
        convo.hide("stop_task")
        self.assertNotIn("stop_task", convo.handle("/tools"))


if __name__ == "__main__":
    unittest.main()
