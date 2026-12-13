# Drawings evolve in place (#93)

Today an approved drawing is frozen: when the idea moves on, the agent draws a new version beside it. From #93 an
agent can **revise** an approved drawing, and approving the revision updates it in place.

## Model

- `RoomState.drawings`: every approved drawing, with a stable `id` ("d1"), its `title`, `kind`, the agent, the ids
  of its elements on the canvas, a `version` (1, 2, 3...) and the proposal that set it.
- A proposal with `revises: "d1"` is a change to that drawing. `elements` is the whole new version (laid out where
  the drawing already is); `before` is the drawing's elements when the change was proposed.
- Approving it (same approval rules as any proposal) removes the drawing's old elements from the canvas, adds the
  new ones, bumps `version` and keeps the `id`. Rejecting leaves the drawing as it is.
- If the drawing changed again before the vote (another revision was approved), the stale revision is rejected
  automatically with summary "Overtaken by a newer version".
- A proposal without `revises` is a new drawing (`version` 1), as today.

## Agents

Sketcher and Architect see each of their approved drawings in full (ids, labels, positions) and choose: revise one
(`"revises": "d1"`) when the conversation changes what that drawing shows, or draw a new one for a new idea.

## UI (Devin)

- Approval card for a revision: "Updates **Home screen** (v2 → v3)" with small before/after previews side by side
  (from `before` and `elements`), the summary, and the usual Approve / Reject.
- On the canvas, optionally a small "v3" tag by each drawing's title; clicking a drawing's chip lists its versions
  later (not in this issue).
