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
BUILD = {"live": "Your app is live. Scan the code to try it.", "failed": "The build failed."}


def _norm(text):
    return " ".join(re.sub(r"[^\w\s]", " ", text.lower()).split())


def spoken_texts(state, now_ms, own_ids=(), window_ms=WINDOW_MS):
    """What Overhear (or anyone else in the room) may have said out loud recently, from GET /api/rooms/:id.
    Spoken-mode lines also yield their sentences, as group_lines splits a heard line at sentence ends."""
    recent = lambda at: now_ms - (at or 0) <= window_ms  # noqa: E731
    agents = state.get("agents", [])
    names = {a.get("id"): a.get("name") for a in agents}
    out = [BUILD.get((state.get("build") or {}).get("status"), "")]
    for p in state.get("proposals", []):
        if recent(p.get("createdAt")):  # announced when pending, even if decided since
            who = names.get(p.get("agentId")) or "The helper"
            out.append(f"{who} has a {p.get('kind')} ready: {p.get('title')}. Approve it on screen.")
        if p.get("status") == "approved":  # no approval time in the state, so any approved one
            out.append(f"Approved. {p.get('title')} is on the canvas.")
    out += [f"Heads up. {n['text']}" for n in state.get("notes", []) if n.get("kind") == "flag" and recent(n.get("at"))]
    # The agent is back to work a second after "interrupted", so go by its last update instead.
    out += [f"Got it, {a.get('name')} is changing course." for a in agents
            if a.get("state") == "interrupted" or recent(a.get("updatedAt"))]
    lines = [t for t in out if t]
    lines += [part for t in lines for part in re.split(r"(?<=[.?!])\s+", t) if part != t]
    lines += [u["text"] for u in state.get("transcript", [])
              if u.get("speakerId") not in own_ids and recent(u.get("at"))]
    return [n for n in (_norm(t) for t in lines) if n]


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
