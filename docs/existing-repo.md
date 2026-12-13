# Bring an existing repo (#92)

The host pastes a GitHub URL so Overhear maps the code the team already has. The agents and the builder then
work with that context, and the Architect draws the current architecture for the team to extend.

## Flow

1. Host: `POST /api/rooms/:id/repo { participantId, url }` (host only, with the host's join key). The server answers
   202 at once and sets `RoomState.repo` to `{ status: "reading" }`; a URL that isn't a GitHub repo is a 400.
2. The server reads the repo through the GitHub REST API (no git, no clone): the file tree of the default branch,
   then up to ~60 key files (README, package manifests, Docker/compose files, entry points, routes and schemas).
   It skips vendored and build folders, binary files and files over 100 KB.
3. A public repo is read anonymously. A private one uses the room's GitHub connection (docs/accounts.md); without
   one, `status: "failed"` with `error: "This repo is private: connect GitHub in Accounts first"`.
4. The model turns the tree and key files into a `RepoMap` (nodes and edges) and a short `summary`. If the model
   fails or returns something unusable, a plain map from the manifests and top-level folders is used instead, so
   a readable repo always ends `ready`.
5. When the map is ready, the Architect proposes a drawing titled **Current architecture**, approved like any other
   proposal (see below).
6. `POST { participantId, remove: true }` clears the repo (204). Adding another URL replaces it.

## What the room sees

`RoomState.repo`: `url`, `fullName` ("owner/name"), `branch`, `status` (`reading` → `ready` | `failed`), `error`,
`summary`, `map` and `at`. **Never a token and never file contents**: those stay on the server for the one read.
For a private repo, the host chooses to share its summary and map (labels, folder paths) with everyone in the room
by adding it; nothing else from its files is shown. Replacing or removing a repo cancels its model call.

`RepoMap`: `nodes` (`service`, `module`, `datastore`, `external`, `screen`, each with a label and maybe a path),
`edges` (`from` → `to`, maybe labelled), `languages` and `entryPoints`.

## Why nodes and edges

The map, drawings and team memory are graphs. Keeping the map as plain nodes and edges now (in memory, on the room)
means a graph database can back it later without changing the contract; that comes with persistence (#94), when
data outlives a session and traversal queries (impact of a change, why a decision was made) pay off.

## Using it

- **Agents**: every agent prompt gets a compact repo section (summary, languages, entry points, nodes and edges),
  so mockups and architecture proposals are drawn against the real system.
- **Builder**: the brief gets the same section.
- **Current architecture**: proposed as a normal pending proposal by the Architect, not placed on the canvas
  directly. Nothing reaches the shared canvas without approval; one click approves it, and once approved it is a
  drawing (#93) that later proposals can revise as the team extends the system.

## Not yet

- **Building onto the repo** (a branch and a PR in their repo) is a later issue; today Build makes a new app from the
  room's designs, with the repo as context.
- Pulling more files on demand (search by name or symbol) and other hosts than GitHub.

## UI (Devin)

A host-only **Add a repo** entry (near Accounts): a URL field and Add. While `reading`, "Reading owner/name…";
when `ready`, the summary, languages and a Remove button; when `failed`, the `error` as is (for the private case,
with a link to Accounts). Guests see the repo name and summary only.
