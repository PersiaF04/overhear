# Build view and steering (contract)

The build becomes visible and steerable. Plain words only in the UI: no "deploy", "brief" or "HTML".

## Stages (`BuildState.stage`)
1. `reading`: "Reading your ideas". Show `inputs` (approved design and decision titles) as chips.
2. `writing`: "Writing the app". `step` holds a live line ("Adding the search box"). The preview fills in.
3. `checking`: "Checking it".
4. `publishing`: "Putting it online". Then `status: "live"` with `url` and the QR.

## Preview
`previewRev` increases while the app is written (throttled to about once a second). When it changes,
fetch `GET /api/rooms/:id/build/preview` (text/html, 204 if nothing yet) and show it in a sandboxed iframe (`srcdoc`).

## Changes
- `POST /api/rooms/:id/build/change` `{ participantId, text }`
  - host: `queued`, then `applying` → `applied` (or `failed`). While writing, the build restarts with the change; once live, a quick update republishes it.
  - anyone else: `suggested`; the host decides with
- `POST /api/rooms/:id/build/change/:changeId` `{ participantId, decision: "apply" | "reject" }` (host only).
- `POST /api/rooms/:id/build/undo` `{ participantId }` (host only): republishes the previous version; 409 with fewer than 2 versions.
- Voice: a line starting "Engineer, …" (or "hey engineer …") while a build exists is treated as a change by the speaker (#212). "Helper, …" only ever goes to the drawing agents, never to the build, and a name in the middle of a sentence triggers nothing.
- Voice: "Engineer, build it" (or deploy / ship / launch it) never builds straight away (#213). It puts a **Build the app** card in Approvals; approving it by the room's rule (host, or everyone) starts the same build as the Build it button, and rejecting it does nothing else. A capped room (or one already building) gets no card: the Engineer chip says why. Changes to an app that is already live ("Engineer, make it dark") stay direct.

Every applied change adds a `BuildVersion`; the UI shows them as a timeline ("Persia asked: make it dark") with Undo.
