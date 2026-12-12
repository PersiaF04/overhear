# Overhear: submission (Orchestra by Stacksquare, 12 Dec 2026)

**One line:** an open mic for your hackathon table. You talk through your idea; a small team of agents takes the notes, draws the mockup and the architecture, and builds a live app, and nothing lands without your approval.

**Problem.** The best hackathon ideas are said out loud and lost the moment someone stops to type. Turning talk into a mockup, a plan and a first build costs the first hours of every hack.

**What it does**
- Everyone joins a room on their own laptop (or by QR) and presses **Start listening**. Each laptop is one speaker, so every line has a name.
- Three agents listen: **Scribe** keeps notes (ideas, decisions, questions, todos, who said them), **Sketcher** draws UI mockups and **Architect** draws architecture on a shared Excalidraw canvas.
- **A person stays in charge.** Every drawing arrives as an approval card with what was said and a preview. The host (or everyone) approves before it lands on the canvas.
- **Steer by voice:** "Helper, put the agents panel on the right." The agent visibly drops what it was doing and redoes it.
- **Mute a voice** and the agents ignore everything that person says. **Disagreements get flagged** with both sides and a next step.
- **Spoken mode:** the helper says when a design is ready, when it is approved and when the app is live.
- **Build & deploy:** the approved designs and notes become a brief; Claude writes a working web app and it is deployed to Vercel, with a QR code to try it on your phone.

**How it's built.** React and Excalidraw in the browser, Chrome speech recognition per laptop, a Node 22 room server streaming state to every browser, and an agent coordinator that batches lines, handles interrupts, validates every model output and runs one Claude call at a time. Built in one afternoon by Claude agents working in parallel lanes, each change reviewed by Devin Review and merged on green CI (38 PRs).

**What's next.** A PolyAI voice front end that hands research to AutoCua browser agents (merged, waiting on keys); telling voices apart on one shared mic; a TuringDB graph of characters, scenes and decisions; fal-generated images in the built apps; sending the brief to a full agent swarm for the real product.

**Links.** Repo: https://github.com/PersiaF04/overhear · Built app from the demo: https://overhear-qc2zr-persia3.vercel.app
