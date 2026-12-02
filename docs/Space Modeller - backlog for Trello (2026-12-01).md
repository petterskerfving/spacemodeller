# Space Modeller: backlog to paste into Trello

Made 1 Dec 2026 from docs/spec.md (roadmap and open questions) for the Crisp course on 3-4 Dec. The phase names and exit criteria are from the spec. The breakdown of phase 2 into cards is Claude's proposal; change it freely.

Checked against the code on 2 Dec 2026: spatial containment and transform parenting are not built yet, groups are, and the open questions now match the spec's full list. Updated the same day: the CLI is imperative first, the declarative file moved to Later.

This file is a snapshot used to create the board. From 2 Dec 2026 the Trello board is the live backlog, and this file is not updated.

How to use: create a board "Space Modeller" with the five lists below. In each list, click "Add a card", paste the lines under that heading, and choose "Create N cards". Trello makes one card per line.

## List: Done

Phase 1: core and storage slice (entities, components, types, connectors and mates, groups as logical membership)
Phase 1: command pipeline with log
Phase 1: behaviour registry (snap-to-grid, connector compatibility, no-overlap)
Phase 1: text and bill-of-materials projections
Phase 1: small shelving catalog
Phase 1: CLI on local files
Phase 1 exit met: a shelving unit is assembled, validated and described in text from the CLI, with tests (pnpm test:story)

## List: Now (Phase 2: server and 3D viewer)

Spatial containment and transform parenting (the other two hierarchies; in the phase 1 roadmap but not built)
Postgres storage: tables models, commands, snapshots, tags, model_references
Persist the log: sequence, actor, application and timestamp on every accepted command
Snapshots every N commands and on explicit save; load = latest snapshot plus later commands
Writes carry the expected sequence number, so concurrent edits fail visibly
HTTP API with an OpenAPI spec
authorize(principal, action, resource) in every request path, returning true for now; owner_id on every model
CLI actions against a model stored on the server: new, create, connect, attach, get, history
Core commands Disconnect, MoveEntity and DeleteEntity, with CLI actions for them
glTF projection of a model
Read-only 3D viewer in the browser (React, react-three-fiber)
3D viewer draws bounding boxes from part envelopes when no asset exists
Phase 2 exit: the same shelving unit is viewed in 3D in the browser

## List: Next (Phase 3: direct manipulation)

Picking in the 3D view
Drag previews with the core running in the browser
Optimistic commands with server confirmation
Composite types: save an assembly as a type and place it as an instance (groups already exist)
CLI undo of the last command, from the command log
Phase 3 exit: a user drags a shelf to a new position and invalid placements show before drop

## List: Later

Phase 4, architecture domain: spaces with open boundaries, wall surfaces, walls and junctions
Phase 4: openings, connecting rooms, the 2D plan projection
Phase 4: placing storage against a wall
Phase 4: applications as scoped lenses (a room planner sees a storage solution as one solitaire)
Phase 4: composite types describe their own parameters and operations (change door colour from a room planner)
Phase 4 exit: a user models one room from a corner, closes it, connects a second room and mounts a rail on a wall
Phase 5, users and sharing: OIDC login, ownership, access entries, groups and roles
Phase 5: broadcast of commands to open viewers
Phase 5 exit: two users in a group view and edit a shared model with different rights
Phase 6, native clients: generated SDKs and a first native viewer using glTF
Not scheduled: declarative model file for the CLI, with apply -f and diff (kubectl style)
Not scheduled: articles, packages and shopping list (commerce domain)
Not scheduled: asset versions per purpose (proxy, real-time, high resolution)

## List: Open questions

Will users mainly model existing spaces they measure, or design new ones? (decides how central tolerances and dimension sources are)
How much construction detail is needed: single-thickness walls, or material layers, quantities and energy data?
Which real modular storage system should the first catalog describe?
If a declarative CLI mode comes, what is its file format? (deferred on 2 Dec 2026; the CLI is imperative first)
Fastify or Hono for the server? (blocks the HTTP API card in Now)
When an edit splits or merges spaces, which space keeps its identity?
What happens when an anchored part is moved after mates to other anchored parts exist: reject, move the mated parts, or let some mates slide?
Should native clients embed the core for offline editing, or always rely on the server?
When does the model need full 3D rotation instead of yaw?
