"""The PolyAI connection: one live Dialog-RSN-1 voice conversation over a WebSocket.

Same interface as service_stub.Conversation (key, instructions, tools, greeting; run, hide, show, tell, end).
The wire format is the OpenAI Realtime API (GA schema): https://docs.poly.ai/api-reference/dialog-rsn-1/reference
Audio is 24 kHz mono PCM16 both ways. The mic streams to PolyAI, which decides when you've finished
speaking; its spoken reply plays on the default speaker, and talking over it stops the playback.
Use headphones, so the agent doesn't hear itself.
"""
import asyncio
import base64
import json
import os
import queue
import threading

URL = os.environ.get("DIALOG_REALTIME_URL", "wss://api.studio.poly.ai/v1/realtime")
RATE = 24000
CHUNK = 2400  # 100 ms of mic audio per message


def tool_specs(tools, hidden):
    """Session tool list: function tools only, without our PolyAI-only extras the API might refuse."""
    def clean(schema):
        if isinstance(schema, dict):
            return {k: clean(v) for k, v in schema.items() if k != "poly_spoken"}
        return schema
    return [{"type": "function", "name": n, "description": t["description"], "parameters": clean(t["parameters"])}
            for n, t in tools.items() if n not in hidden]


class Speaker:
    """Plays PCM16 chunks on a background output stream; clear() drops what hasn't played yet."""

    def __init__(self):
        import sounddevice as sd
        self.q = queue.Queue()
        self.buf = b""
        self.stream = sd.RawOutputStream(samplerate=RATE, channels=1, dtype="int16", callback=self._fill)
        self.stream.start()

    def _fill(self, out, frames, _time, _status):
        need = frames * 2
        while len(self.buf) < need and not self.q.empty():
            self.buf += self.q.get_nowait()
        chunk, self.buf = self.buf[:need], self.buf[need:]
        out[:] = chunk + b"\x00" * (need - len(chunk))

    def play(self, pcm):
        self.q.put(pcm)

    def clear(self):
        with self.q.mutex:
            self.q.queue.clear()
        self.buf = b""

    def close(self):
        self.stream.stop()
        self.stream.close()


class Conversation:
    def __init__(self, key, instructions, tools, greeting):
        if not key:
            raise RuntimeError("Polyai_API_KEY is missing from voice/.env")
        self.key, self.instructions, self.tools, self.greeting = key, instructions, tools, greeting
        self.hidden = set()
        self.ws = None
        self.loop = None
        self.ending = False
        self.done = None

    # --- called from tools and other threads -------------------------------------------------
    def hide(self, tool_name):
        self.hidden.add(tool_name)
        self._threadsafe(self._send_tools())

    def show(self, tool_name):
        self.hidden.discard(tool_name)
        self._threadsafe(self._send_tools())

    def tell(self, text):
        """Add a message (e.g. a task report) and have the agent answer it out loud."""
        self._threadsafe(self._say_to_model(text))

    def end(self):
        """Close once the current reply (the goodbye) has been spoken."""
        self.ending = True

    def _threadsafe(self, coro):
        if self.loop and self.ws:
            try:
                running = asyncio.get_running_loop()
            except RuntimeError:
                running = None
            if running is self.loop:
                self.loop.create_task(coro)
            else:
                asyncio.run_coroutine_threadsafe(coro, self.loop)
        else:
            coro.close()

    # --- protocol ------------------------------------------------------------------------------
    async def _send(self, event):
        await self.ws.send(json.dumps(event))

    async def _send_tools(self):
        await self._send({"type": "session.update", "session": {"tools": tool_specs(self.tools, self.hidden)}})

    async def _say_to_model(self, text):
        await self._send({"type": "conversation.item.create",
                          "item": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}})
        await self._send({"type": "response.create"})

    async def _call_tool(self, call_id, name, raw_args):
        try:
            args = json.loads(raw_args or "{}")
            if name in self.hidden or name not in self.tools:
                result = {"ok": False, "error": f"{name} is not available right now"}
            else:
                result = await asyncio.to_thread(self.tools[name]["function"], **args)
        except Exception as e:  # a tool error is reported to the model, never fatal
            result = {"ok": False, "error": str(e)}
        print(f"[tool] {name} -> {json.dumps(result, default=str)[:200]}", flush=True)
        await self._send({"type": "conversation.item.create",
                          "item": {"type": "function_call_output", "call_id": call_id, "output": json.dumps(result, default=str)}})
        await self._send({"type": "response.create"})

    async def _mic(self):
        import sounddevice as sd
        q = asyncio.Queue()

        def on_audio(data, _frames, _time, _status):
            self.loop.call_soon_threadsafe(q.put_nowait, bytes(data))

        with sd.RawInputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=CHUNK, callback=on_audio):
            while not self.done.is_set():
                pcm = await q.get()
                await self._send({"type": "input_audio_buffer.append", "audio": base64.b64encode(pcm).decode()})

    async def run(self):
        import websockets
        self.loop = asyncio.get_running_loop()
        self.done = asyncio.Event()
        speaker = Speaker()
        heard = []
        try:
            async with websockets.connect(URL, additional_headers={"X-API-KEY": self.key}, max_size=None) as ws:
                self.ws = ws
                await ws.recv()  # session.created
                await self._send({"type": "session.update", "session": {
                    "type": "realtime", "instructions": self.instructions,
                    "audio": {"input": {"format": {"type": "audio/pcm", "rate": RATE},
                                        "turn_detection": {"type": "server_vad", "create_response": True}}},
                    "tools": tool_specs(self.tools, self.hidden), "tool_choice": "auto"}})
                await self._say_to_model(f"Greet the team with exactly: {self.greeting}")
                mic = asyncio.create_task(self._mic())
                print("Listening. Talk to the agent; Ctrl+C ends it.", flush=True)
                async for raw in ws:
                    e = json.loads(raw)
                    t = e.get("type", "")
                    if t == "response.output_audio.delta":
                        speaker.play(base64.b64decode(e["delta"]))
                    elif t == "response.output_audio_transcript.delta":
                        heard.append(e["delta"])
                    elif t == "input_audio_buffer.speech_started":
                        speaker.clear()  # barge-in: stop talking when someone speaks
                    elif t == "conversation.item.input_audio_transcription.completed":
                        print(f"you: {e.get('transcript', '').strip()}", flush=True)
                    elif t == "response.function_call_arguments.done":
                        self.loop.create_task(self._call_tool(e["call_id"], e["name"], e.get("arguments")))
                    elif t == "error":
                        print(f"[polyai error] {e.get('error', {}).get('message', e)}", flush=True)
                    elif t == "response.done":
                        if heard:
                            print(f"agent: {''.join(heard).strip()}", flush=True)
                            heard.clear()
                        if self.ending:
                            await asyncio.sleep(1.5)  # let the goodbye finish playing
                            break
                self.done.set()
                mic.cancel()
        finally:
            self.ws = None
            speaker.close()
