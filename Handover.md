# Handover

11 Dec 2026 · state of Space Modeller after the first web view, delete, the authoring layer with supporting parts, and the three hierarchies, all merged into `main`.

## Where things stand

- Phase 1 (core, storage domain with the demo-shelf catalog, CLI on local files) is built and tested. All tests passed on 2 Dec 2026, including the end-to-end shelving story.
- A first web view, `packages/web`, builds the demo shelf in 3D in the browser on top of the unchanged core: a palette whose compatible connectors light up, snapping, a hover preview through the pipeline, bill of materials, incomplete list and undo. Decisions are in the spec under "First web view"; four questions it raised are at the end of the open questions (a dry-run check, connector positions, undo as a command, which way is the front of a part).
- Material for the job application of 11 Dec: `README.md` (a draft for Petter to rewrite) and `docs/demo-shot-list.md` (a 90-second recording).
- A new package, `packages/authoring` (merged 10 Dec 2026, petterskerfving/spacemodeller#6), turns actions into core commands so clients share them: attach, delete, undo, ids, and supporting parts. The web view uses it; the CLI is meant to in phase 2. Adding a shelf now brings its four pins in one gesture, and deleting it takes them away; see "Authoring layer" and "Supporting parts come with the part" in the spec. An orange spot now means the action also completes a waiting connector already there (accepted by the owner).
- All three hierarchies are now in the core (merged 11 Dec 2026, petterskerfving/spacemodeller#9): spatial containment and transform parenting join groups, with `SetContainer` and `SetParent`, and `container` and `parent` on `CreateEntity`. A child's transform is relative to its parent. See "Spatial containment and transform parenting" in the spec. No client uses them yet; the CLI takes them through `apply`.
- `Disconnect` and `MoveEntity` are in the core (11 Dec 2026, petterskerfving/spacemodeller#11), with `sm move`, `sm disconnect` and `sm delete` on the local CLI. `SetParent` no longer moves things. Assemblies are built (11 Dec 2026, on the "Assemblies" card): a unit is the parent of its parts, a shelf's pins are its children, and `sm move` moves the unit, or a shelf within it with its pins plugged into the holes where they land. The CLI example and the web view build the bookcase as an assembly; see "Assemblies" in the spec. The web view moves things too (11 Dec 2026, "Move in the web view" card): ↑/↓ moves a selected shelf one hole row with its pins, double-click selects the unit and the arrow keys move it along the floor; see "Move" under "First web view". It was added ahead of phase 2 as the main moment of the demo for the job application.
- The core can fork an editor (`editor.fork()`, 11 Dec 2026, "Fork an editor" card), and the authoring actions start from a fork instead of replaying the log. With six shelves, attach (run for every hover preview) went from 241 ms to 31 ms and move from 32 ms to 6 ms; in the browser each hover stalled about 480 ms more before. About 55 ms per hover remain with or without the fork, probably drawing the scene; not yet looked into. Undo still replays.
- Next is phase 2: server, Postgres, HTTP API with OpenAPI. The web view is its first client.
- `docs/spec.md` is the source of truth; `CLAUDE.md` holds the ground rules and the routine for starting and ending a session with Claude.
- The backlog lives in Trello: https://trello.com/b/cHFih5hK/space-modeller (private). It was imported from `docs/Space Modeller - backlog for Trello (2026-12-01).md` with Trello's AI, which grouped some lines into one card; the board is the live backlog and the file is not kept in sync.

## Known gaps

- The open question Fastify or Hono blocks the HTTP API card.
- The four findings from the review of the authoring layer were fixed and merged (petterskerfving/spacemodeller#8).
- Phase 2's API must accept a batch of commands all or nothing, since one action can become several commands (see "Authoring layer").
- Decided 2 Dec 2026: the CLI is imperative first (one action per command against a stored model). The declarative model file is deferred. DeleteEntity (10 Dec), Disconnect and MoveEntity (11 Dec) are in the core.

## How to run

```
nvm use            # Node 22
pnpm install
pnpm test          # unit tests
pnpm test:story    # phase 1 exit criterion
pnpm sm get <model> -o text
pnpm --filter @space-model/web dev   # the web view (actions come from packages/authoring)
pnpm --filter @space-model/web build # static site in packages/web/dist
```

## Access

- Private GitHub repo; the local `main` branch is pushed to `origin`.
- Read access for the course goes through a fine-grained token limited to this one repo, read-only, short expiry. The token is never stored in the repo or in any file. Revoke it after the course.
