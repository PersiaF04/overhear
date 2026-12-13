"""Echo guard for the shared mic (#104): drop lines the mic heard from Overhear's own speakers.

The browser speaks (src/features/voice/speaker.ts) but this is a separate process, so it can't see the
"overhear:speaking" event. Instead it rebuilds what the room may have said out loud from the room state
(the spoken-mode templates in useSpokenMode.ts, plus recent transcript lines from other participants such
as the Researcher or a remote caller) and drops a heard line that closely matches one of them.
Limits: a person who repeats a recent line word for word is dropped too, and new spoken templates must be
added here to be guarded.
"""
import difflib
import re

WINDOW_MS = 60_000
RATIO = 0.8
FIXED = ["Your app is live. Scan the code to try it.", "The build failed."]


def _norm(text):
    return " ".join(re.sub(r"[^\w\s]", " ", text.lower()).split())


def spoken_texts(state, now_ms, own_ids=(), window_ms=WINDOW_MS):
    """What Overhear (or anyone else in the room) may have said out loud recently, from GET /api/rooms/:id."""
    recent = lambda at: now_ms - (at or 0) <= window_ms  # noqa: E731
    agents = {a.get("id"): a.get("name") for a in state.get("agents", [])}
    out = list(FIXED)
    out += [u["text"] for u in state.get("transcript", []) if u.get("speakerId") not in own_ids and recent(u.get("at"))]
    for p in state.get("proposals", []):
        who = agents.get(p.get("agentId")) or "The helper"
        out.append(f"{who} has a {p.get('kind')} ready: {p.get('title')}. Approve it on screen.")
        out.append(f"Approved. {p.get('title')} is on the canvas.")
    out += [f"Heads up. {n['text']}" for n in state.get("notes", []) if n.get("kind") == "flag" and recent(n.get("at"))]
    out += [f"Got it, {a.get('name')} is changing course." for a in state.get("agents", [])
            if a.get("state") == "interrupted"]
    return [_norm(t) for t in out if t]


def is_echo(text, spoken, ratio=RATIO):
    """True when text closely matches, or is a 4+ word piece of, something said recently."""
    heard = _norm(text)
    if not heard:
        return False
    for said in spoken:
        if difflib.SequenceMatcher(None, heard, said).ratio() > ratio:
            return True
        if len(heard.split()) >= 4 and f" {heard} " in f" {said} ":
            return True
    return False
