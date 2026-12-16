// Recorded demo conversation for the replay fallback: two people at a hackathon table
// brainstorming "Cursor for storytelling", plus the agent outputs recorded against it.
// Data only. Element coordinates are relative to (0,0); the player moves each drawing to free space.
import type { NoteKind, ProposalKind, SkeletonElement } from "../../src/shared/contract.ts";

export interface DemoLine {
  /** ms from the start of the replay */
  at: number;
  speaker: string;
  text: string;
}

export interface DemoNote {
  kind: NoteKind;
  text: string;
  by?: string;
}

export interface DemoAgent {
  id: string;
  name: string;
  role: string;
}

export interface DemoProposal {
  kind: ProposalKind;
  title: string;
  summary: string;
  elements: SkeletonElement[];
  notes?: DemoNote[];
  /** #215: a build card's recorded app, published instead of calling the model when the card is approved. */
  page?: string;
}

/** An agent reacting at a point in the script. Exactly one of notes / proposal is set. */
export interface DemoEvent {
  at: number;
  agentId: string;
  task: string;
  /** The agent was steered by a directive: show "interrupted" before it starts. */
  interrupt?: boolean;
  notes?: DemoNote[];
  proposal?: DemoProposal;
}

export interface DemoScript {
  lines: DemoLine[];
  agents: DemoAgent[];
  events: DemoEvent[];
}

export const AGENTS: DemoAgent[] = [
  { id: "scribe", name: "Scribe", role: "Keeps notes of ideas, decisions and questions" },
  { id: "sketcher", name: "Sketcher", role: "Draws screen mockups" },
  { id: "architect", name: "Architect", role: "Draws how the system fits together" },
  { id: "engineer", name: "Engineer", role: "Builds, changes and deploys the app" },
];

const LINES: DemoLine[] = [
  { at: 0, speaker: "Persia", text: "Okay so I keep coming back to the story editor idea. Like Premiere Pro, but agent-native." },
  { at: 6500, speaker: "Sam", text: "Agent-native meaning what, exactly? The agents do the editing?" },
  { at: 11500, speaker: "Persia", text: "Meaning you open it and it just asks you, what story are you thinking about? And you talk it through." },
  { at: 18000, speaker: "Sam", text: "And then a team of agents goes off and builds something. A writer, a storyboarder, an editor." },
  { at: 23500, speaker: "Persia", text: "Right, and what you get back is a rough playable storyboard. Stick figures on a timeline, not a finished film." },
  { at: 30500, speaker: "Sam", text: "So it's Cursor for storytelling. You steer, they do the grunt work." },
  { at: 35500, speaker: "Persia", text: "Helper, draw the main editor screen." },
  { at: 40000, speaker: "Sam", text: "It should feel like Premiere. Media bin on the left, a preview monitor in the middle, timeline at the bottom." },
  { at: 47500, speaker: "Persia", text: "Plus an agents panel, so you can see who's working on what, and an approvals panel." },
  { at: 54000, speaker: "Sam", text: "Why approvals? Can't the agents just change the cut?" },
  { at: 58500, speaker: "Persia", text: "Because you want to approve changes in context. You hit play and it shows ten seconds either side of the edit." },
  { at: 66000, speaker: "Sam", text: "Oh nice, so you see the new shot with what comes before and after it, then accept or reject." },
  { at: 72500, speaker: "Persia", text: "Exactly. And under the hood there's a graph of characters, scenes and shots." },
  { at: 78500, speaker: "Sam", text: "So you could search like, every scene where Maya is in the kitchen, and jump straight there." },
  { at: 85000, speaker: "Persia", text: "Yes, and the agents use the same graph, so the storyboarder knows who's in which shot." },
  { at: 91000, speaker: "Sam", text: "Helper, put the agents panel on the right and add a timeline along the bottom." },
  { at: 96500, speaker: "Persia", text: "How's this different from the one-shot video generators though? Judges will ask that." },
  { at: 102000, speaker: "Sam", text: "Those give you one clip and you re-roll the whole thing. Here you edit the story shot by shot." },
  { at: 108000, speaker: "Persia", text: "And it stays editable. Every shot is a clip on the timeline you can swap, trim or ask an agent to redo." },
  { at: 113500, speaker: "Sam", text: "Okay, for the demo let's do one story end to end, maybe a two-minute short." },
  { at: 118500, speaker: "Persia", text: "Agreed. Open question is whether the storyboard frames are generated or drawn as stick figures." },
  { at: 123500, speaker: "Sam", text: "Stick figures for now. Fast, cheap, and it's obviously a draft, which is the point." },
  { at: 129000, speaker: "Persia", text: "I'm not sure. Real generated frames would look way better in front of judges." },
  { at: 134500, speaker: "Sam", text: "But generation is slow and burns credits. If it stalls live, the whole demo dies." },
  { at: 143000, speaker: "Persia", text: "Engineer, build it." },
];

// --- Sketcher: first mockup (~900x600). Agents panel bottom-left, approvals right. ---
const MOCKUP_V1: SkeletonElement[] = [
  { type: "rectangle", id: "m1-frame", x: 0, y: 0, width: 900, height: 600, strokeColor: "#1e1e1e", backgroundColor: "#f8f9fa" },
  { type: "rectangle", id: "m1-bar", x: 0, y: 0, width: 900, height: 44, backgroundColor: "#343a40", strokeColor: "#343a40", label: { text: "Storyteller  ·  What story are you thinking about?" } },
  { type: "rectangle", id: "m1-bin", x: 20, y: 60, width: 200, height: 300, backgroundColor: "#e7f5ff", label: { text: "Media bin\ncharacters · scenes · shots" } },
  { type: "rectangle", id: "m1-preview", x: 240, y: 60, width: 420, height: 300, backgroundColor: "#ffffff", label: { text: "Preview monitor\n(stick-figure storyboard)" } },
  { type: "ellipse", id: "m1-play", x: 425, y: 300, width: 50, height: 40, backgroundColor: "#ffc9c9", label: { text: "▶" } },
  { type: "rectangle", id: "m1-approvals", x: 680, y: 60, width: 200, height: 300, backgroundColor: "#fff9db", label: { text: "Approvals" } },
  { type: "rectangle", id: "m1-card", x: 695, y: 110, width: 170, height: 110, backgroundColor: "#ffffff", label: { text: "Editor: swap shot 4\n▶ play ±10 s\n✓ approve   ✕ reject" } },
  { type: "rectangle", id: "m1-agents", x: 20, y: 380, width: 200, height: 200, backgroundColor: "#ebfbee", label: { text: "Agents" } },
  { type: "text", id: "m1-ag1", x: 35, y: 420, text: "● Writer: drafting act 2", fontSize: 14 },
  { type: "text", id: "m1-ag2", x: 35, y: 450, text: "● Storyboarder: shot 6", fontSize: 14 },
  { type: "text", id: "m1-ag3", x: 35, y: 480, text: "○ Editor: waiting", fontSize: 14 },
  { type: "rectangle", id: "m1-timeline", x: 240, y: 380, width: 640, height: 200, backgroundColor: "#f1f3f5", label: { text: "" } },
  { type: "text", id: "m1-tl-title", x: 255, y: 390, text: "Timeline", fontSize: 16 },
  { type: "rectangle", id: "m1-c1", x: 255, y: 430, width: 120, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 1" } },
  { type: "rectangle", id: "m1-c2", x: 380, y: 430, width: 160, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 2" } },
  { type: "rectangle", id: "m1-c3", x: 545, y: 430, width: 100, height: 50, backgroundColor: "#ffd8a8", label: { text: "Shot 3 *" } },
  { type: "rectangle", id: "m1-c4", x: 650, y: 430, width: 210, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 4" } },
  { type: "rectangle", id: "m1-a1", x: 255, y: 500, width: 390, height: 40, backgroundColor: "#a5d8ff", label: { text: "Dialogue" } },
  { type: "line", id: "m1-playhead", x: 560, y: 420, width: 0, height: 140, strokeColor: "#e03131", points: [[0, 0], [0, 140]] },
];

// --- Sketcher: revised after "agents panel on the right, timeline along the bottom". ---
const MOCKUP_V2: SkeletonElement[] = [
  { type: "rectangle", id: "m2-frame", x: 0, y: 0, width: 900, height: 600, strokeColor: "#1e1e1e", backgroundColor: "#f8f9fa" },
  { type: "rectangle", id: "m2-bar", x: 0, y: 0, width: 900, height: 44, backgroundColor: "#343a40", strokeColor: "#343a40", label: { text: "Storyteller  ·  What story are you thinking about?" } },
  { type: "rectangle", id: "m2-bin", x: 20, y: 60, width: 180, height: 320, backgroundColor: "#e7f5ff", label: { text: "Media bin\ncharacters\nscenes\nshots" } },
  { type: "rectangle", id: "m2-preview", x: 215, y: 60, width: 470, height: 320, backgroundColor: "#ffffff", label: { text: "Preview monitor\n(stick-figure storyboard)" } },
  { type: "ellipse", id: "m2-play", x: 425, y: 325, width: 50, height: 40, backgroundColor: "#ffc9c9", label: { text: "▶" } },
  { type: "rectangle", id: "m2-agents", x: 700, y: 60, width: 180, height: 320, backgroundColor: "#ebfbee", label: { text: "" } },
  { type: "text", id: "m2-ag-title", x: 715, y: 70, text: "Agents", fontSize: 18 },
  { type: "rectangle", id: "m2-writer", x: 715, y: 105, width: 150, height: 38, backgroundColor: "#ffffff", label: { text: "Writer · act 2" } },
  { type: "rectangle", id: "m2-board", x: 715, y: 150, width: 150, height: 38, backgroundColor: "#ffffff", label: { text: "Storyboarder · shot 6" } },
  { type: "rectangle", id: "m2-editor", x: 715, y: 195, width: 150, height: 38, backgroundColor: "#ffffff", label: { text: "Editor · waiting" } },
  { type: "rectangle", id: "m2-card", x: 715, y: 250, width: 150, height: 115, backgroundColor: "#fff9db", label: { text: "Approve?\nswap shot 4\n▶ ±10 s  ✓  ✕" } },
  { type: "rectangle", id: "m2-timeline", x: 20, y: 400, width: 860, height: 180, backgroundColor: "#f1f3f5", label: { text: "" } },
  { type: "text", id: "m2-tl-title", x: 35, y: 408, text: "Timeline   00:00 ─ 02:00", fontSize: 16 },
  { type: "rectangle", id: "m2-c1", x: 35, y: 440, width: 140, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 1" } },
  { type: "rectangle", id: "m2-c2", x: 180, y: 440, width: 200, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 2" } },
  { type: "rectangle", id: "m2-c3", x: 385, y: 440, width: 120, height: 50, backgroundColor: "#ffd8a8", label: { text: "Shot 3 *" } },
  { type: "rectangle", id: "m2-c4", x: 510, y: 440, width: 210, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 4" } },
  { type: "rectangle", id: "m2-c5", x: 725, y: 440, width: 140, height: 50, backgroundColor: "#d0bfff", label: { text: "Shot 5" } },
  { type: "rectangle", id: "m2-a1", x: 35, y: 505, width: 470, height: 40, backgroundColor: "#a5d8ff", label: { text: "Dialogue" } },
  { type: "rectangle", id: "m2-a2", x: 510, y: 505, width: 355, height: 40, backgroundColor: "#c3fae8", label: { text: "Music" } },
  { type: "line", id: "m2-playhead", x: 445, y: 432, width: 0, height: 140, strokeColor: "#e03131", points: [[0, 0], [0, 140]] },
];

// --- Architect: voice -> transcript -> agent team -> approval -> timeline/preview, plus story graph. ---
const box = (id: string, x: number, y: number, w: number, h: number, text: string, bg: string): SkeletonElement =>
  ({ type: "rectangle", id, x, y, width: w, height: h, backgroundColor: bg, label: { text } });
const arrow = (id: string, from: string, to: string, x: number, y: number, w: number, h: number, text?: string): SkeletonElement =>
  ({ type: "arrow", id, x, y, width: w, height: h, start: { id: from }, end: { id: to }, ...(text ? { label: { text } } : {}) });

const ARCHITECTURE: SkeletonElement[] = [
  box("a-voice", 0, 40, 150, 80, "Voice\n(mic in the browser)", "#ffc9c9"),
  box("a-transcript", 210, 40, 160, 80, "Live transcript", "#e7f5ff"),
  box("a-team", 430, 0, 220, 160, "Agent team\nwriter · storyboarder · editor", "#ebfbee"),
  box("a-approval", 710, 40, 170, 80, "Approval\nplay ±10 s in context", "#fff9db"),
  box("a-timeline", 710, 230, 170, 90, "Timeline + preview\nmonitor", "#d0bfff"),
  box("a-graph", 430, 250, 220, 110, "Story graph\ncharacters · scenes · shots", "#ffd8a8"),
  box("a-search", 210, 270, 160, 70, "Search\n\"Maya in the kitchen\"", "#f1f3f5"),
  arrow("a-r1", "a-voice", "a-transcript", 150, 80, 60, 0),
  arrow("a-r2", "a-transcript", "a-team", 370, 80, 60, 0, "what story?"),
  arrow("a-r3", "a-team", "a-approval", 650, 80, 60, 0, "proposed edits"),
  arrow("a-r4", "a-approval", "a-timeline", 795, 120, 0, 110, "approved"),
  arrow("a-r5", "a-team", "a-graph", 540, 160, 0, 90, "reads / writes"),
  arrow("a-r6", "a-graph", "a-search", 430, 305, -60, 0),
  arrow("a-r7", "a-graph", "a-timeline", 650, 290, 60, -15, "shots"),
];

/** #215: the app the replay's build card publishes when approved: recorded, so the demo builds with no model. */
const DEMO_PAGE = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Storyboard editor</title>
<style>body{margin:0;font:16px system-ui,sans-serif;background:#111;color:#eee}header{padding:12px 16px;background:#1c1c1c;font-weight:600}
main{display:grid;gap:12px;padding:12px;grid-template-columns:1fr}@media(min-width:800px){main{grid-template-columns:1fr 2fr 1fr}}
section{background:#1c1c1c;border-radius:8px;padding:12px}h2{margin:0 0 8px;font-size:14px;color:#aaa}
.shot{display:inline-block;min-width:88px;min-height:44px;margin:4px;padding:8px;border-radius:6px;background:#333}.on{outline:2px solid #4dabf7}
button{min-height:44px;padding:0 16px;border:0;border-radius:6px;background:#4dabf7;color:#000;font:inherit}</style></head>
<body><header>Storyboard editor · "Maya's kitchen"</header><main>
<section><h2>Media bin</h2><p>Maya, kitchen, morning</p><p>Sam, hallway, night</p></section>
<section><h2>Preview</h2><p id="now">Shot 1: Maya opens the fridge</p><button id="ok">Accept edit</button></section>
<section><h2>Agents</h2><p>Writer: drafting scene 2</p><p>Storyboarder: 3 stick-figure frames</p></section>
<section style="grid-column:1/-1"><h2>Timeline</h2><div id="shots"></div></section></main>
<script>const shots=["Maya opens the fridge","Empty shelf","Sam walks in","They laugh"];const el=document.getElementById("shots");
shots.forEach((t,i)=>{const b=document.createElement("button");b.className="shot";b.textContent=(i+1)+". "+t;
b.onclick=()=>{document.querySelectorAll(".shot").forEach(x=>x.classList.remove("on"));b.classList.add("on");document.getElementById("now").textContent="Shot "+(i+1)+": "+t};el.append(b)});
document.getElementById("ok").onclick=e=>{e.target.textContent="Accepted ✓"};</script></body></html>`;

export const DEMO: DemoScript = {
  lines: LINES,
  agents: AGENTS,
  events: [
    {
      at: 31500, agentId: "scribe", task: "Writing up the idea",
      notes: [
        { kind: "idea", text: "Agent-native story editor, like Premiere Pro", by: "Persia" },
        { kind: "idea", text: "Opens with \"What story are you thinking about?\" and you talk it through", by: "Persia" },
        { kind: "idea", text: "Agent team (writer, storyboarder, editor) builds a rough playable stick-figure storyboard", by: "Sam" },
        { kind: "idea", text: "\"Cursor for storytelling\": you steer, the agents do the grunt work", by: "Sam" },
      ],
    },
    {
      at: 36500, agentId: "sketcher", task: "Drawing the main editor screen", interrupt: true,
      proposal: {
        kind: "mockup",
        title: "Main editor screen",
        summary: "Premiere-style layout: media bin, preview monitor, approvals on the right, agents panel and a timeline of stick-figure shots.",
        elements: MOCKUP_V1,
      },
    },
    {
      at: 61000, agentId: "scribe", task: "Noting the panels",
      notes: [
        { kind: "decision", text: "Panels: media bin, preview monitor, timeline, agents panel, approvals panel" },
        { kind: "idea", text: "Approve changes in context: play 10 s either side of the edit, then accept or reject", by: "Persia" },
      ],
    },
    {
      at: 80000, agentId: "architect", task: "Mapping voice to timeline",
      proposal: {
        kind: "architecture",
        title: "How it fits together",
        summary: "Voice becomes a transcript, the agent team proposes edits, you approve them in context and they land on the timeline. A story graph backs search.",
        elements: ARCHITECTURE,
        notes: [{ kind: "decision", text: "A graph of characters, scenes and shots is shared by the agents and search" }],
      },
    },
    {
      at: 92000, agentId: "sketcher", task: "Moving agents right, timeline to the bottom", interrupt: true,
      proposal: {
        kind: "mockup",
        title: "Editor screen, revised",
        summary: "Agents panel moved to the right with the approval card under it; the timeline now runs along the whole bottom.",
        elements: MOCKUP_V2,
      },
    },
    {
      at: 124500, agentId: "scribe", task: "Capturing decisions and open questions",
      notes: [
        { kind: "idea", text: "Unlike one-shot video generators, you edit the story shot by shot and it stays editable", by: "Sam" },
        { kind: "todo", text: "Demo one two-minute story end to end", by: "Sam" },
        { kind: "question", text: "Storyboard frames: generated images or stick figures?", by: "Persia" },
        { kind: "decision", text: "Stick figures for now: fast, cheap and obviously a draft", by: "Sam" },
      ],
    },
    {
      at: 139000, agentId: "scribe", task: "Spotted a disagreement",
      notes: [
        { kind: "flag", text: "Persia wants generated frames for judges; Sam wants stick figures for reliability. Decide: stick figures live, generated frames in the video?", by: "Persia & Sam" },
      ],
    },
    {
      at: 143500, agentId: "engineer", task: "Proposing a build",
      proposal: {
        kind: "build",
        title: "Build the app",
        summary: "Persia asked the Engineer to build the app from the approved designs and notes.",
        elements: [],
        page: DEMO_PAGE,
      },
    },
  ],
};

export const SCRIPTS: Record<string, DemoScript> = { demo: DEMO };
