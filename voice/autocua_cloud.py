"""Minimal MCP client for the team's hosted AutoCua browser (streamable HTTP, JSON-RPC over SSE).

Settings come from voice/.env: AUTOCUA_MCP_URL and AUTOCUA_MCP_TOKEN. Stdlib only.
"""
import json
import os
import time
import urllib.request

FINAL = {"succeeded", "failed", "cancelled"}


class Cloud:
    def __init__(self, url=None, token=None, opener=urllib.request.urlopen):
        self.url = url or os.environ["AUTOCUA_MCP_URL"]
        self.headers = {"authorization": "Bearer " + (token or os.environ["AUTOCUA_MCP_TOKEN"]),
                        "content-type": "application/json", "accept": "application/json, text/event-stream"}
        self.open, self.sid, self.n = opener, None, 0

    def _post(self, method, params, notify=False):
        body = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notify:
            self.n += 1
            body["id"] = self.n
        headers = dict(self.headers, **({"mcp-session-id": self.sid} if self.sid else {}))
        req = urllib.request.Request(self.url, json.dumps(body).encode(), headers)
        with self.open(req, timeout=60) as r:
            self.sid = r.headers.get("mcp-session-id") or self.sid
            text = r.read().decode("utf-8", "replace")
        msgs = [json.loads(ln[5:]) for ln in text.splitlines() if ln.startswith("data:")]
        if not msgs and text.strip().startswith("{"):
            msgs = [json.loads(text)]
        reply = next((m for m in reversed(msgs) if m.get("id") == body.get("id")), None)
        if reply and "error" in reply:
            raise RuntimeError(reply["error"].get("message", "mcp error"))
        return reply.get("result") if reply else None

    def connect(self):
        self._post("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                  "clientInfo": {"name": "overhear-researcher", "version": "1"}})
        self._post("notifications/initialized", {}, notify=True)
        return self

    def call(self, tool, **args):
        res = self._post("tools/call", {"name": tool, "arguments": args}) or {}
        if res.get("structuredContent"):
            return res["structuredContent"]
        text = "".join(c.get("text", "") for c in res.get("content", []) if c.get("type") == "text")
        try:
            return json.loads(text)
        except ValueError:
            return {"text": text}


def answer_of(task):
    """The final answer in a get_task result, whatever the field is called."""
    for k in ("answer", "result", "final_answer", "output", "message", "summary", "text"):
        if task.get(k):
            return str(task[k])
    return json.dumps(task)[:1500]


def run(task, on_live=None, poll=5, timeout=600, cloud=None):
    """Run one browser task on the hosted AutoCua; calls on_live(url) once the live view exists."""
    c = cloud or Cloud().connect()
    started = c.call("start_task", task=task)
    tid = started.get("id") or started.get("task_id")
    if not tid:
        return {"ok": False, "error": f"start_task gave no id: {answer_of(started)}"}
    if on_live and started.get("live_url"):
        on_live(started["live_url"])
    deadline = time.time() + timeout
    while time.time() < deadline:
        t = c.call("get_task", task_id=tid)
        if t.get("state") in FINAL:
            return {"ok": t["state"] == "succeeded", "result" if t["state"] == "succeeded" else "error": answer_of(t)}
        time.sleep(poll)
    c.call("cancel_task", task_id=tid)
    return {"ok": False, "error": "timed out"}
