"""Researcher tests against a fake Overhear server. Run: python -m unittest discover voice"""
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import researcher as rs  # noqa: E402
from overhear_voice import Overhear  # noqa: E402

POSTS = []
KEYS = []


class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        POSTS.append((self.path, body))
        KEYS.append(self.headers.get("x-overhear-key"))
        out = json.dumps({"id": "res", "key": "k1"} if self.path.endswith("/join") else {"ok": True}).encode()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


def line(i, text, speaker="ana", ignored=False):
    return {"id": i, "text": text, "speakerId": speaker, "ignored": ignored}


class ResearcherTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        POSTS.clear()
        self.room = Overhear(f"http://127.0.0.1:{self.srv.server_port}", "ABCDE", name="Researcher")
        self.room.join()

    def test_sends_join_key(self):
        self.room.join()
        self.room.say("hello")
        self.assertEqual(KEYS[-1], "k1")

    def test_trigger(self):
        self.assertEqual(rs.task_of("Helper, research vector DBs"), "research vector DBs")
        self.assertEqual(rs.task_of("  helper: find a mic on Amazon"), "find a mic on Amazon")
        self.assertEqual(rs.task_of("Helper look up Vercel pricing"), "look up Vercel pricing")
        self.assertEqual(rs.task_of("find a standing desk on Amazon"), "find a standing desk on Amazon")
        self.assertEqual(rs.task_of("Researcher, compare Deepgram and ElevenLabs"), "compare Deepgram and ElevenLabs")
        for text in ["Helper, draw a login screen", "please research this", "Helper, researching", "Research: x"]:
            self.assertIsNone(rs.task_of(text), text)

    def test_tracks_only_new_lines(self):
        bot = rs.Researcher(self.room, runner=lambda t: {})
        bot.prime({"transcript": [line("1", "Helper, research old stuff")]})
        bot.new_tasks({"transcript": [line("1", "Helper, research old stuff"), line("2", "Helper, find muted", ignored=True),
                                      line("3", "Helper, find mine", speaker="res"), line("4", "Helper, compare A and B")]})
        self.assertEqual([t for t, _ in bot.queue], ["compare A and B"])
        bot.new_tasks({"transcript": [line("4", "Helper, compare A and B")]})
        self.assertEqual(len(bot.queue), 1)

    def test_drops_tasks_when_the_speaker_is_muted_later(self):
        ran = []
        bot = rs.Researcher(self.room, runner=lambda t: ran.append(t) or {})
        bot.new_tasks({"transcript": [line("1", "Helper, research cats"), line("2", "Helper, research dogs")]})
        bot.drop_muted({"transcript": [line("1", "Helper, research cats", ignored=True), line("2", "Helper, research dogs")]})
        self.assertEqual([t for t, _ in bot.queue], ["research dogs"])

    def test_muted_slots_free_up_in_the_same_poll(self):
        bot = rs.Researcher(self.room, runner=lambda t: {})
        old = [line(str(i), f"Helper, research old{i}") for i in range(rs.MAX_QUEUE)]
        bot.poll({"transcript": old})
        muted = [dict(u, ignored=True) for u in old[:2]]
        bot.poll({"transcript": muted + old[2:] + [line("n1", "Helper, research new1"), line("n2", "Helper, research new2")]})
        self.assertEqual([t for t, _ in bot.queue], [f"research old{rs.MAX_QUEUE - 1}", "research new1", "research new2"])

    def test_posts_report_lines(self):
        tasks = []
        bot = rs.Researcher(self.room, runner=lambda t: tasks.append(t) or {"ok": True, "result": "A - $5 - https://a.com/x\n\nB - https://b.com"})
        bot.new_tasks({"transcript": [line("9", "Helper, find a mic")]})
        self.assertTrue(bot.run_next())
        self.assertFalse(bot.run_next())
        self.assertTrue(tasks[0].startswith("find a mic.") and "full URL" in tasks[0])
        self.assertEqual(POSTS[0], ("/api/rooms/ABCDE/join", {"name": "Researcher"}))
        self.assertEqual(POSTS[1], ("/api/rooms/ABCDE/consent", {"participantId": "res"}))  # #119
        said = [b["text"] for p, b in POSTS[2:]]
        self.assertTrue(all(p == "/api/rooms/ABCDE/utterances" and b["participantId"] == "res" for p, b in POSTS[2:]))
        self.assertEqual(said, ["On it: find a mic", "Research: A - $5 - https://a.com/x", "Research: B - https://b.com"])
        self.assertFalse(any(rs.task_of(s) for s in said))

    def test_queue_cap(self):
        bot = rs.Researcher(self.room, runner=lambda t: {})
        bot.new_tasks({"transcript": [line(str(i), f"Helper, search thing {i}") for i in range(5)]})
        self.assertEqual(len(bot.queue), rs.MAX_QUEUE)


if __name__ == "__main__":
    unittest.main()


class ClaudeEngineTest(unittest.TestCase):
    def test_claude_cmd_only_allows_web_tools(self):
        import researcher
        argv = researcher.claude_cmd("find desks")
        self.assertIn("-p", argv)
        self.assertEqual(argv[argv.index("--tools") + 1], "WebSearch,WebFetch")
        self.assertIn("--strict-mcp-config", argv)


class CloudClientTest(unittest.TestCase):
    def test_start_then_poll_until_done(self):
        import io
        import autocua_cloud as ac
        replies = iter([
            {"structuredContent": {"id": "t1", "state": "queued", "live_url": "http://x/live"}},
            {"structuredContent": {"id": "t1", "state": "running"}},
            {"structuredContent": {"id": "t1", "state": "succeeded", "answer": "3 desks"}},
        ])

        class Resp(io.BytesIO):
            headers = {}
            def __enter__(self): return self
            def __exit__(self, *a): pass

        def opener(req, timeout):
            body = json.loads(req.data)
            return Resp(("data: " + json.dumps({"jsonrpc": "2.0", "id": body["id"], "result": next(replies)})).encode())

        live = []
        out = ac.run("find desks", on_live=live.append, poll=0, cloud=ac.Cloud("http://mcp", "tok", opener))
        self.assertEqual(out, {"ok": True, "result": "3 desks"})
        self.assertEqual(live, ["http://x/live"])
