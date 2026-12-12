"""Researcher: a side agent that browses with AutoCua when someone says "Helper, research ..." and posts findings.

Run: voice/.venv/Scripts/python voice/researcher.py --room ABCDE [--server http://localhost:8787]
Needs OPENROUTER_API_KEY in voice/.env.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from collections import deque

from overhear_voice import Overhear, load_env

TRIGGER = re.compile(r"^\s*helper[,:]?\s+(research|find|look up|search|compare)\b", re.I)
HOW = " Report the 3 best results, each as: name - price if any - full URL. Keep it short."
MAX_QUEUE = 3


def task_of(text):
    """The task inside a trigger line, or None if the line is not for the Researcher."""
    m = TRIGGER.match(text or "")
    return text[m.start(1):].strip() if m else None


class Researcher:
    def __init__(self, room, runner=None):
        self.room, self.runner = room, runner or run_task
        self.seen, self.queue = set(), deque()

    def prime(self, state):
        self.seen.update(u["id"] for u in state.get("transcript", []))

    def new_tasks(self, state):
        """Queue tasks from utterances not seen before, skipping ignored lines and our own."""
        for u in state.get("transcript", []):
            if u["id"] in self.seen:
                continue
            self.seen.add(u["id"])
            if u.get("ignored") or u.get("speakerId") == self.room.pid:
                continue
            task = task_of(u.get("text", ""))
            if not task:
                continue
            if len(self.queue) >= MAX_QUEUE:
                self.room.say(f"Research queue is full, skipping: {task}")
                continue
            self.queue.append(task)

    def run_next(self):
        if not self.queue:
            return False
        task = self.queue.popleft()
        self.room.say(f"On it: {task}")
        report = self.runner(task + "." + HOW)
        for line in report_lines(report):
            self.room.say(line)
        return True


def report_lines(report):
    text = str(report.get("result") or report.get("error") or "no result") if isinstance(report, dict) else str(report)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()][:8] or ["no result"]
    return [f"Research: {ln[:1500]}" for ln in lines]


def run_task(task):
    """Run AutoCua in browser mode in a child process (overhear_voice.py --agent) and return its report."""
    fd, result = tempfile.mkstemp(suffix=".json", prefix="overhear-research-")
    os.close(fd)
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "overhear_voice.py")
    # stdin stays open: the child treats a line (or EOF) on stdin as "stop".
    proc = subprocess.Popen([sys.executable, script, "--agent", "--task", task, "--result", result], stdin=subprocess.PIPE)
    proc.wait()
    try:
        with open(result, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"ok": False, "error": f"agent exited with code {proc.returncode}"}
    finally:
        proc.stdin.close()
        try:
            os.remove(result)
        except OSError:
            pass


def main():
    load_env()
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--room", required=True)
    ap.add_argument("--server", default="http://localhost:8787")
    args = ap.parse_args()
    room = Overhear(args.server, args.room, name="Researcher")
    room.join()
    bot = Researcher(room)
    first = room.call("GET", "")
    bot.prime(first["data"] if first["ok"] else {})
    print(f"Researcher joined room {args.room}; say 'Helper, research ...'")
    while True:
        r = room.call("GET", "")
        if r["ok"]:
            bot.new_tasks(r["data"])
        if not bot.run_next():
            time.sleep(2)


if __name__ == "__main__":
    main()
