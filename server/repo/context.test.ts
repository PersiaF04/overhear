import { test } from "node:test";
import assert from "node:assert/strict";
import type { RoomRepo } from "../../src/shared/contract.ts";
import { agentById, buildPrompt } from "../agents/agents.ts";
import { makeBrief } from "../build/brief.ts";
import { createRooms } from "../room.ts";
import { drawMap, proposeCurrent, repoContext } from "./context.ts";

const repo: RoomRepo = {
  url: "https://github.com/acme/shop", fullName: "acme/shop", branch: "main", status: "ready", at: 1,
  summary: "A small shop: a React web app over a Node API and Postgres.",
  map: { languages: ["TypeScript"], entryPoints: ["server/index.ts"],
    nodes: [{ id: "web", kind: "screen", label: "Shop web", path: "web" }, { id: "api", kind: "service", label: "API", path: "server" },
      { id: "db", kind: "datastore", label: "Postgres" }],
    edges: [{ from: "web", to: "api", label: "JSON" }, { from: "api", to: "db" }] },
};

test("repoContext: summary, languages, parts and links; nothing until the repo is ready", () => {
  const lines = repoContext(repo).join("\n");
  assert.match(lines, /acme\/shop \(branch main\)/);
  assert.match(lines, /A small shop/);
  assert.match(lines, /- service "API" \(server\)/);
  assert.match(lines, /- "Shop web" -> "API" \(JSON\)/);
  assert.deepEqual(repoContext({ ...repo, status: "reading" }), []);
  assert.deepEqual(repoContext(undefined), []);
});

test("agent prompts and the build brief include the repo summary and map", () => {
  const rooms = createRooms(); const r = rooms.createRoom("Shop"); rooms.setRepo(r.id, repo);
  const room = rooms.get(r.id)!;
  for (const id of ["scribe", "sketcher", "architect"]) assert.match(buildPrompt(agentById(id), room, []), /A small shop[\s\S]*- datastore "Postgres"/);
  const brief = makeBrief(room);
  assert.match(brief, /## Existing repo[\s\S]*A small shop[\s\S]*"API" -> "Postgres"/);
  assert.doesNotMatch(makeBrief({ ...room, repo: undefined }), /Existing repo/);
});

test("drawMap: layered boxes (screens, then services, then stores) joined by bound arrows", () => {
  const els = drawMap(repo, { x: 1000, y: 0 });
  const box = (t: string) => els.find((e) => e.label?.text === t)!;
  assert.ok(box("Shop web").y < box("API").y && box("API").y < box("Postgres").y);
  assert.equal(box("Postgres").type, "ellipse"); assert.equal(box("Shop web").x, 1000);
  const arrows = els.filter((e) => e.type === "arrow");
  assert.deepEqual(arrows.map((a) => [a.start!.id, a.end!.id]), [[box("Shop web").id, box("API").id], [box("API").id, box("Postgres").id]]);
});

test("proposeCurrent: the Architect proposes 'Current architecture' as a pending proposal beside the canvas", () => {
  const rooms = createRooms(); const r = rooms.createRoom("Shop");
  proposeCurrent(rooms)(r.id, repo);
  const [p] = rooms.get(r.id)!.proposals;
  assert.equal(p.title, "Current architecture"); assert.equal(p.agentId, "architect");
  assert.equal(p.kind, "architecture"); assert.equal(p.status, "pending");
  assert.equal(p.elements.filter((e) => e.type !== "arrow").length, 3);
  proposeCurrent(rooms)(r.id, repo);
  const ids = rooms.get(r.id)!.proposals.flatMap((x) => x.elements.map((e) => e.id));
  assert.equal(new Set(ids).size, ids.length, "a second map never reuses the first one's element ids");
});
