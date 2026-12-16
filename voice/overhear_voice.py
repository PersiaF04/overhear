"""Overhear's voice: a PolyAI live voice agent sitting at the hackathon table.

Run: voice/.venv/Scripts/python voice/overhear_voice.py --room ABCDE [--server http://localhost:8787]
Keys come from voice/.env (Polyai_API_KEY, OPENROUTER_API_KEY). Without voice/service.py it uses the stdin stub.
"""
import argparse
import asyncio
import inspect
import json
import os
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))

INSTRUCTIONS = """You are Overhear's voice: a hackathon helper sitting at the team's table.
Keep spoken replies short: one or two sentences.
When the team asks for a drawing, sketch, diagram or design, call ask_helper with their request.
Send research and anything that needs the web to browser_use; when its report comes back, summarise it in 2-3 sentences.
Use room_status to answer questions about notes, proposals, flags or the build.
Never deploy without an explicit yes: ask "Deploy to Vercel now?" and call build_and_deploy with confirmed=true only after the user says yes."""
GREETING = "Hi, I'm Overhear's voice. Ask me to sketch, research or check on the room."


class Overhear:
    """Small urllib client for the Overhear room API, joined as one voice participant."""

    def __init__(self, server, room, name="Voice agent", host_id=None, host_key=None):
        self.base, self.room, self.name, self.pid, self.key = server.rstrip("/"), room, name, None, None
        self.host_id = host_id  # the host's participant id, if the host lent it for votes and builds
        self.host_key = host_key  # ...with the host's join key, which the server checks (#54)

    @property
    def voter(self):
        return self.host_id or self.pid

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        headers = {"content-type": "application/json"}
        pid = (body or {}).get("participantId") if isinstance(body, dict) else None
        key = self.key if pid and pid == self.pid else self.host_key if pid and pid == self.host_id else None
        if key:
            headers["x-overhear-key"] = key
        req = urllib.request.Request(f"{self.base}/api/rooms/{self.room}{path}", data=data, method=method, headers=headers)
        try:
            # bandit B310 reviewed (#234): the room server URL the operator passed.
            with urllib.request.urlopen(req, timeout=15) as r:  # nosec B310
                raw = r.read()
                return {"ok": True, "status": r.status, "data": json.loads(raw) if raw else None}
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read()).get("error")
            except Exception:
                err = e.reason
            return {"ok": False, "status": e.code, "error": err}
        except (urllib.error.URLError, OSError) as e:
            return {"ok": False, "error": f"server unreachable: {e}"}

    def join(self):
        r = self.call("POST", "/join", {"name": self.name})
        if not r["ok"]:
            raise RuntimeError(f"could not join room {self.room}: {r.get('error')}")
        self.pid, self.key = r["data"]["id"], r["data"].get("key")
        # #119: the server takes no lines without consent; whoever runs this voice accepts for it (docs/privacy.md).
        # A 404 is an older server without the route.
        c = self.call("POST", "/consent", {"participantId": self.pid})
        if not c["ok"] and c.get("status") != 404:
            raise RuntimeError(f"could not accept for the voice in room {self.room}: {c.get('error')}")
        # Not registered as listening: in everyone mode that would make every proposal wait for the voice's vote.
        return r["data"]

    def say(self, text):
        r = self.call("POST", "/utterances", {"participantId": self.pid, "text": text})
        return {"ok": r["ok"], "error": r.get("error")} if not r["ok"] else {"ok": True, "said": text}


class Tasks:
    """One AutoCua browser agent at a time, run as a subprocess of this script (--agent)."""

    def __init__(self, room, convo_ref):
        self.room, self.convo_ref, self.proc, self.loop = room, convo_ref, None, None

    def tell(self, text):
        convo = self.convo_ref.get("c")
        if not convo:
            return
        out = convo.tell(text)
        if inspect.iscoroutine(out) and self.loop:
            asyncio.run_coroutine_threadsafe(out, self.loop)

    def start(self, task):
        if self.proc and self.proc.poll() is None:
            return {"ok": False, "error": "a browser task is already running; stop it first"}
        fd, result = tempfile.mkstemp(suffix=".json", prefix="overhear-voice-")
        os.close(fd)
        self.proc = subprocess.Popen([sys.executable, os.path.abspath(__file__), "--agent", "--task", task, "--result", result],
                                     stdin=subprocess.PIPE, text=True)
        threading.Thread(target=self.wait, args=(self.proc, task, result), daemon=True).start()
        self._toggle(True)
        return {"ok": True, "started": task}

    def wait(self, proc, task, result):
        proc.wait()
        try:
            with open(result, encoding="utf-8") as f:
                report = json.load(f)
        except (OSError, ValueError):
            report = {"ok": False, "error": f"agent exited with code {proc.returncode}"}
        finally:
            try:
                os.remove(result)
            except OSError:
                pass
        self._toggle(False)
        summary = str(report.get("result") or report.get("error") or "no result")[:1500]
        self.tell(f"[browser use report] task: {task}\n{summary}")
        self.room.say(f"Research result on {task}: {summary[:600]}")

    def stop(self):
        if not self.proc or self.proc.poll() is not None:
            return {"ok": False, "error": "no browser task is running"}
        try:
            self.proc.stdin.write("stop\n")
            self.proc.stdin.flush()
        except OSError:
            self.proc.terminate()
        return {"ok": True, "stopping": True}

    def _toggle(self, running):
        convo = self.convo_ref.get("c")
        if convo:
            (convo.show if running else convo.hide)("stop_task")


def make_tools(room, tasks, convo_ref):
    def get_time():
        return {"time": datetime.now().strftime("%H:%M"), "date": datetime.now().strftime("%A %d %B %Y")}

    def say_to_room(text):
        return room.say(text)

    def ask_helper(instruction):
        return room.say(f"Helper, {instruction.strip()}")

    def room_status():
        r = room.call("GET", "")
        if not r["ok"]:
            return r
        s = r["data"]
        pending = [p["title"] for p in s.get("proposals", []) if p.get("status") == "pending"]
        build = s.get("build", {})
        return {"ok": True, "notes": len(s.get("notes", [])),
                "flags": sum(1 for n in s.get("notes", []) if n.get("kind") == "flag"),
                "pending_proposals": pending, "build": {"status": build.get("status"), "url": build.get("url")}}

    def approve(proposal_title):
        r = room.call("GET", "")
        if not r["ok"]:
            return r
        want = proposal_title.strip().lower()
        pending = [p for p in r["data"].get("proposals", []) if p.get("status") == "pending"]
        hits = [p for p in pending if p["title"].lower() == want] or [p for p in pending if want in p["title"].lower()]
        if len(hits) != 1:
            why = "several proposals match; ask which one" if hits else "no pending proposal with that title"
            return {"ok": False, "error": why, "pending": [p["title"] for p in hits or pending]}
        match = hits[0]
        v = room.call("POST", f"/proposals/{match['id']}/vote", {"participantId": room.voter, "vote": "approve"})
        if not v["ok"]:
            return v
        return {"ok": True, "title": match["title"], "status": v["data"].get("status"),
                "note": "voted as the host" if room.host_id else "the voice agent's own vote does not decide proposals; pass --host-id to vote for the host"}

    def build_and_deploy(confirmed=False):
        if confirmed is not True:
            return {"ok": False, "error": "not confirmed: ask 'Deploy to Vercel now?' and call again with confirmed=true only after a yes"}
        if not room.host_id and room.call("GET", "").get("data", {}).get("hostId") != room.pid:
            return {"ok": False, "error": "only the host can deploy: press Build in the app, or restart the voice agent with --host-id"}
        r = room.call("POST", "/build", {"participantId": room.voter})
        return {"ok": True, "started": True} if r["ok"] else r

    def end_conversation():
        convo = convo_ref.get("c")
        if convo:
            convo.end()
        return {"ok": True}

    def tool(description, function, **props):
        required = [k for k in props if k != "confirmed"]
        return {"description": description, "function": function,
                "parameters": {"type": "object", "properties": props, "required": required}}

    text = {"type": "string"}
    return {
        "get_time": tool("Current local time and date.", get_time),
        "say_to_room": tool("Add a line to the room transcript that Overhear's agents hear.", say_to_room, text=text),
        "ask_helper": tool("Ask Overhear's agents (Sketcher, Architect) to act, e.g. draw a login screen.", ask_helper, instruction=text),
        "room_status": tool("Counts of notes and flags, pending proposal titles, and build status and URL.", room_status),
        "approve": tool("Vote to approve a pending proposal by title.", approve, proposal_title=text),
        "build_and_deploy": tool("Build and deploy the approved designs to Vercel. Only with confirmed=true after the user said yes.",
                                 build_and_deploy, confirmed={"type": "boolean"}),
        "browser_use": tool("Start a browser agent to research or do a web task; its report arrives later.", lambda task: tasks.start(task), task=text),
        "stop_task": tool("Stop the running browser task.", lambda: tasks.stop()),
        "end_conversation": tool("End the voice conversation.", end_conversation),
    }


def agent_process(task, result):
    """Child process: run AutoCua in browser mode until done or a line arrives on stdin."""
    from AutoCua.agent_launcher import run_agent
    stop = threading.Event()
    threading.Thread(target=lambda: (sys.stdin.readline(), stop.set()), daemon=True).start()
    kwargs = dict(mode="browser", provider="openrouter", model=os.environ.get("VOICE_AGENT_MODEL", "gemini-4-hydrogen"),
                  task=task, stop_event=stop)
    params = inspect.signature(run_agent).parameters
    if not any(p.kind == p.VAR_KEYWORD for p in params.values()):
        kwargs = {k: v for k, v in kwargs.items() if k in params}
    try:
        out = {"ok": True, "result": run_agent(**kwargs)}
    except Exception as e:
        out = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    if stop.is_set() and out["ok"]:
        out["result"] = f"stopped early. {out['result'] or ''}"
    with open(result, "w", encoding="utf-8") as f:
        json.dump(out, f, default=str)


def load_env():
    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(HERE, ".env"))
    except ImportError:
        pass


def main():
    load_env()  # before argparse so OVERHEAR_HOST_ID in voice/.env is picked up
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--room")
    ap.add_argument("--server", default="http://localhost:8787")
    ap.add_argument("--host-id", default=os.environ.get("OVERHEAR_HOST_ID"),
                    help="host's participant id (localStorage in the host's browser) so the voice can vote and build as host")
    ap.add_argument("--agent", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--task", help=argparse.SUPPRESS)
    ap.add_argument("--result", help=argparse.SUPPRESS)
    a = ap.parse_args()
    if a.agent:
        return agent_process(a.task, a.result)
    if not a.room:
        ap.error("--room is required")
    sys.path.insert(0, HERE)
    try:
        import service
        print("Using PolyAI (voice/service.py).")
    except ImportError:
        import service_stub as service
        print("NOTE: voice/service.py not found, using the typed stub. Call tools with /tool name {json}.")
    # The host's join key comes only from the environment (voice/.env), never argv, so other processes can't read it.
    room = Overhear(a.server, a.room, host_id=a.host_id, host_key=os.environ.get("OVERHEAR_HOST_KEY"))
    room.join()
    print(f"Joined room {a.room} as {room.name}.")
    convo_ref = {}
    tasks = Tasks(room, convo_ref)
    convo = service.Conversation(os.environ.get("Polyai_API_KEY", ""), INSTRUCTIONS, make_tools(room, tasks, convo_ref), GREETING)
    convo_ref["c"] = convo
    convo.hide("stop_task")

    async def run():
        tasks.loop = asyncio.get_running_loop()
        await convo.run()

    try:
        asyncio.run(run())
    finally:
        tasks.stop()


if __name__ == "__main__":
    main()
