"""Stand-in for service.py (the PolyAI connection) that talks over stdin/stdout.

Same interface as service.Conversation: typed lines go in, replies are printed.
Call a tool with `/tool name {"arg": "value"}`, list them with `/tools`, leave with `/quit`.
"""
import asyncio
import json


class Conversation:
    def __init__(self, key, instructions, tools, greeting):
        self.key, self.instructions, self.tools, self.greeting = key, instructions, tools, greeting
        self.hidden = set()
        self.ended = False

    def hide(self, tool_name):
        self.hidden.add(tool_name)

    def show(self, tool_name):
        self.hidden.discard(tool_name)

    def tell(self, text):
        print(f"[told] {text}", flush=True)

    def end(self):
        self.ended = True

    def handle(self, line):
        """Handle one typed line and return the reply text."""
        line = line.strip()
        if line == "/quit":
            self.end()
            return "bye"
        if line == "/tools":
            return ", ".join(n for n in self.tools if n not in self.hidden)
        if not line.startswith("/tool "):
            return "(stub: no voice model here; call a tool with /tool name {json})"
        name, _, raw = line[6:].strip().partition(" ")
        if name not in self.tools or name in self.hidden:
            return f"no tool named {name}"
        try:
            args = json.loads(raw) if raw.strip() else {}
            return json.dumps(self.tools[name]["function"](**args))
        except Exception as e:  # the stub reports errors instead of crashing the session
            return f"tool error: {e}"

    async def run(self):
        print(self.greeting, flush=True)
        while not self.ended:
            try:
                line = await asyncio.to_thread(input, "> ")
            except EOFError:
                break
            print(self.handle(line), flush=True)
