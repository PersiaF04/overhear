"""Local voice sidecar (#233): POST /speak {"text": "..."} -> audio/wav from Kokoro-82M, on CPU.

  pip install -r voice/requirements-tts.txt     (a clean venv: see README, Local voice)
  python voice/tts_server.py [--host 127.0.0.1] [--port 8788] [--voice bm_george]
Then run the room server with OVERHEAR_TTS=local OVERHEAR_TTS_URL=http://127.0.0.1:8788.
GET /health answers once the model is loaded. Spoken text is never logged.
"""
import argparse
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

import kokoro_safe

MAX_BODY = 8_192
MAX_CHARS = 1_000  # the room server already cuts lines to 300


def make_handler(speak):
    """speak(text) -> 16-bit mono PCM at 24 kHz: Kokoro in production, a fake in tests."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self._send(200, b"ok", "text/plain") if self.path == "/health" else self._send(404, b"not found")

        def do_POST(self):
            if self.path != "/speak":
                return self._send(404, b"not found")
            size = int(self.headers.get("content-length") or 0)
            if size > MAX_BODY:
                return self._send(413, b"too long")
            try:
                text = json.loads(self.rfile.read(size) or b"{}").get("text")
            except (ValueError, AttributeError):
                return self._send(400, b"body must be JSON")
            if not isinstance(text, str) or not text.strip():
                return self._send(400, b"text is required")
            try:
                audio = kokoro_safe.to_wav(speak(text.strip()[:MAX_CHARS]))
            except Exception as e:  # keep serving; the room server stays silent for this line
                print(f"speak failed: {type(e).__name__}", file=sys.stderr)
                return self._send(500, b"speak failed")
            self._send(200, audio, "audio/wav")

        def _send(self, status, body, kind="text/plain"):
            self.send_response(status)
            self.send_header("content-type", kind)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    return Handler


def main(argv=None, engine=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8788)
    p.add_argument("--voice", default=os.environ.get("OVERHEAR_TTS_VOICE", kokoro_safe.VOICE))
    args = p.parse_args(argv)
    kokoro_safe.guard(strict=os.environ.get("OVERHEAR_TTS_STRICT", "1") != "0")
    engine = engine or kokoro_safe.Kokoro(args.voice)
    server = HTTPServer((args.host, args.port), make_handler(engine.speak))  # one line at a time: the model isn't shared
    print(f"Local voice on http://{args.host}:{server.server_port} ({args.voice})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
