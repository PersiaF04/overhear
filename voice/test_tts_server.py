import io
import json
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import HTTPServer

from tts_server import make_handler

PCM = bytes(range(10))


class TtsServerTest(unittest.TestCase):
    """The sidecar's request handling, with the model faked (no download in CI)."""

    def setUp(self):
        self.heard = []

        def speak(text):
            if text == "explode":
                raise RuntimeError("model failed")
            self.heard.append(text)
            return PCM

        self.server = HTTPServer(("127.0.0.1", 0), make_handler(speak))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def post(self, body, path="/speak"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data=data, method="POST")) as r:  # nosec B310
                return r.status, r.headers["content-type"], r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers["content-type"], e.read()

    def test_speak_returns_wav(self):
        status, kind, body = self.post({"text": "  Your app is live.  "})
        self.assertEqual((status, kind), (200, "audio/wav"))
        with wave.open(io.BytesIO(body)) as w:
            self.assertEqual((w.getframerate(), w.readframes(5)), (24_000, PCM))
        self.assertEqual(self.heard, ["Your app is live."])

    def test_bad_requests(self):
        self.assertEqual(self.post(b"not json")[0], 400)
        self.assertEqual(self.post({"text": "  "})[0], 400)
        self.assertEqual(self.post({"words": "hi"})[0], 400)
        self.assertEqual(self.post(b"[1]")[0], 400)
        self.assertEqual(self.post({"text": "x" * 9_000})[0], 413)
        self.assertEqual(self.post({"text": "hi"}, path="/other")[0], 404)
        self.assertEqual(self.heard, [])

    def test_model_error_is_a_500_and_the_server_keeps_serving(self):
        self.assertEqual(self.post({"text": "explode"})[0], 500)
        self.assertEqual(self.post({"text": "still here"})[0], 200)

    def test_health(self):
        with urllib.request.urlopen(self.base + "/health") as r:  # nosec B310
            self.assertEqual(r.read(), b"ok")


if __name__ == "__main__":
    unittest.main()
