import { test } from "node:test";
import assert from "node:assert/strict";
import { createRooms } from "../room.ts";
import { makeBrief, describeElements } from "./brief.ts";

test("describeElements: boxes in reading order with sizes, arrows by label", () => {
  const lines = describeElements([
    { type: "rectangle", id: "b", x: 300, y: 10, width: 100, height: 40, label: { text: "Search" } },
    { type: "rectangle", id: "a", x: 10, y: 15, width: 200, height: 40, label: { text: "Logo" } },
    { type: "text", x: 10, y: 200, text: "Footer" },
    { type: "arrow", x: 0, y: 0, start: { id: "a" }, end: { id: "b" } },
    { type: "rectangle", x: 0, y: 500 },
  ]);
  assert.deepEqual(lines, [
    '- rectangle "Logo" at (10, 15) 200x40',
    '- rectangle "Search" at (300, 10) 100x40',
    '- text "Footer" at (10, 200)',
    '- arrow "Logo" -> "Search"',
  ]);
});

test("makeBrief: idea, notes by kind, approved proposals only", () => {
  const rooms = createRooms();
  const room = rooms.createRoom("Plant app");
  const note = (kind: "idea" | "decision" | "todo", text: string) => ({ id: text, kind, text, at: 0 });
  rooms.addNotes(room.id, [note("idea", "An app that reminds you to water plants"), note("decision", "Mobile first"), note("todo", "Pick colours")]);
  const base = { agentId: "sketcher", kind: "mockup" as const, notes: [], basedOn: [] };
  rooms.addProposal(room.id, { ...base, title: "Home screen", summary: "List of plants.", elements: [{ type: "rectangle", x: 0, y: 0, width: 10, height: 10, label: { text: "Plant list" } }] });
  rooms.addProposal(room.id, { ...base, agentId: "architect", title: "Rejected idea", summary: "No.", elements: [] });
  const host = rooms.join(room.id, "Ana");
  rooms.vote(room.id, room.proposals[0].id, host.id, "approve");
  rooms.vote(room.id, room.proposals[1].id, host.id, "reject");
  const brief = makeBrief(rooms.get(room.id)!);
  assert.match(brief, /^# Plant app\n\nProduct idea: An app that reminds you to water plants\n/);
  assert.match(brief, /## Decisions\n- Mobile first/);
  assert.match(brief, /## To do\n- Pick colours/);
  assert.match(brief, /## Approved designs \(1\)\n\n### Home screen \(mockup\)\nList of plants\.\n\n- rectangle "Plant list" at \(0, 0\) 10x10/);
  assert.doesNotMatch(brief, /Rejected idea/);
});
