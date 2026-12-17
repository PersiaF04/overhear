# Demo (2 minutes at the table)

Setup before judges arrive: `npm start` on Persia's laptop, `cloudflared tunnel --url http://localhost:8787` for the HTTPS link, room open on the projector laptop (host), second laptop joined with the room code. Chrome, mic allowed on both.

| Time | What happens | Say |
| --- | --- | --- |
| 0:00-0:15 | Room on screen, empty canvas | "At a hackathon the best ideas are said out loud and lost the moment someone stops to type. Overhear is an open mic for your table." |
| 0:15-0:20 | Both press **Start listening** | "Each of us joins on our own laptop, so it knows who said what." |
| 0:20-0:55 | Talk through the story-editor idea (lines below) | (natural conversation) |
| 0:55-1:10 | Notes fill in; Sketcher and Architect go thinking -> drawing; approval cards appear with "what was said" and a preview | "Three agents are listening: a scribe, a sketcher and an architect. Nothing lands without us." |
| 1:10-1:20 | Host taps **Approve**; mockup lands on both screens | "The host approves, and it lands on everyone's canvas." |
| 1:20-1:40 | Say: "Helper, put the agents panel on the right and add a timeline along the bottom." Sketcher flashes interrupted, then proposes the revision | "We steer it by voice, mid-task." |
| 1:40-1:55 | Approve the revision; show the notes rail | "Decisions, questions and todos, with who said them." |
| 1:55-2:00 | | "Agents do the work; the team stays in charge. Overhear." |

Lines to say (0:20-0:55):
- A: "We want to build an agent-native video editor, like Premiere Pro but you just tell it the story."
- B: "Yeah, you say what story you're thinking about and a team of agents builds a rough stick-figure storyboard on a timeline."
- A: "Left side a media bin with characters and scenes, a preview monitor in the middle, and an agents panel."
- B: "And you approve changes by watching them, like ten seconds either side of the edit."
- A: "Helper, draw the main editor screen."

Fallback (no wifi or mic): **Demo > Replay demo conversation** plays the same story with recorded agent outputs; approve the cards live. It ends with "Engineer, build it.": approve the **Build the app** card and a recorded app goes live with no model call (#215). Backup video: `docs/demo.mp4` (record before 18:00).

Q&A prep:
- *How does it know who's speaking?* Each laptop transcribes its own mic, so speaker = participant; no diarisation step.
- *What models?* Each agent turn is one Claude call (`claude -p`), with strict JSON output validated before it reaches the room.
- *Why approval?* Orchestra's theme: agents do the work, a person stays in charge. Host mode or everyone mode.
- *What's next?* More tools beyond Excalidraw (Figma, a code scaffold from the approved architecture), and a desktop app that listens without a browser tab.
