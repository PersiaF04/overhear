# Team memory (#95)

A team's rooms leave decisions, todos, ideas and drawings behind; a room's repo (#92) names the parts of their code.
Team memory keeps both in one graph, so a later room can ask "what did we decide about payments before, and where?"
and the Architect draws against it.

## The graph

Behind a small port, `server/memory/ports.ts` (`GraphStore`): `upsertNodes`, `upsertEdges`, `match` (a typed
`(from)-[edge]->(to)` pattern, never raw Cypher in callers), `neighbors(id, depth)` and `removeRoom`.

| Node | Made from | Props |
| --- | --- | --- |
| Team | the server's team | — |
| Room | a room | title, at |
| Person | a signed-in participant (#94) | the Overhear user id only: no name, no email |
| Repo | `RoomState.repo` once ready | fullName ("owner/name"), repo |
| Component | each `RepoMap` node | label, kind, path, repo |
| Decision, Todo, Idea | a room's notes of those kinds | text, at, room, roomTitle |
| Drawing | an approved drawing (#93) | title, version, room |

| Edge | From → to |
| --- | --- |
| DECIDED_IN | Decision / Todo / Idea / Drawing → Room |
| ABOUT | Decision / Todo / Idea → the Component or Repo its text names |
| OWNS | Team → Room, Team → Repo, Repo → Component |
| MENTIONS | Room → the Repo it brought in; Person → a Room they joined |
| SUPERSEDES | a newer Decision → the one it replaces |

Every node and edge carries its team, and every query is scoped to one team: one team never sees another's graph.

## Stores

- **In memory** (default, and in tests): nothing to set up; lost on restart.
- **Neo4j** (the product, AuraDB): set `OVERHEAR_NEO4J_URI`, `OVERHEAR_NEO4J_USER` and `OVERHEAR_NEO4J_PASSWORD`.
  The `neo4j-driver` package is loaded only then, so tests and default runs need no Neo4j.
- **TuringDB** (later): a pilot for versioned architecture history (a graph per release), once its hosting, access
  control and compliance are checked. It would be one more adapter behind the same port.

## Teams before accounts

Until accounts carry teams (#94), a team is just an id: `OVERHEAR_TEAM`, one per server. Team memory is **off unless it
is set**, because every room on the server then shares what it decided with every other room (and their guests): set
it only on a server that one team uses. `GET /api/teams/:team/memory?about=` (`TeamMemory`) answers only for
that team and only with the `x-overhear-team-key` header equal to `OVERHEAR_TEAM_KEY`; while either is unset it is a 404.

## What goes in, and what never does

- **In**: note text the room already sees (decisions, todos, ideas), drawing titles, the repo map's labels and paths.
- **Never**: transcript lines, names or emails, tokens, file contents.
- **Write-through**: whenever a room's notes, drawings or repo change, its part of the graph is rewritten from
  `RoomState` (a note edited or removed in the room changes or leaves the graph too).
- **Deleting a room** (#119) deletes its Room node, every node made from it and their edges. Repos and components
  stay: other rooms may use them. If the store is down, the removal is retried every 30 seconds, and at every start
  the server removes any Room whose room no longer exists.

## Agents

When a room has a repo, the Architect's prompt gets a short block (at most ~1,500 characters): "What the team
decided before about these parts", newest first, each with its room and date.
