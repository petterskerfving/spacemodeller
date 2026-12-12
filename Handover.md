# Handover

12 Dec 2026 · state of Space Modeller after the first web view, the authoring layer, assemblies, drag, two browsers sharing a model through a server, and the CLI on that server.

## Where things stand

- Phase 1 (core, storage domain with the demo-shelf catalog, CLI on local files) is built and tested. All tests passed on 2 Dec 2026, including the end-to-end shelving story.
- A first web view, `packages/web`, builds the demo shelf in 3D in the browser on top of the unchanged core: a palette whose compatible connectors light up, snapping, a hover preview through the pipeline, bill of materials, incomplete list and undo. Decisions are in the spec under "First web view"; four questions it raised are at the end of the open questions (a dry-run check, connector positions, undo as a command, which way is the front of a part).
- Material for the job application of 11 Dec: `README.md` (a draft for Petter to rewrite) and `docs/demo-shot-list.md` (a 90-second recording).
- A new package, `packages/authoring` (merged 10 Dec 2026, petterskerfving/spacemodeller#6), turns actions into core commands so clients share them: attach, delete, undo, ids, and supporting parts. The web view uses it; the CLI is meant to in phase 2. Adding a shelf now brings its four pins in one gesture, and deleting it takes them away; see "Authoring layer" and "Supporting parts come with the part" in the spec. An orange spot now means the action also completes a waiting connector already there (accepted by the owner).
- All three hierarchies are now in the core (merged 11 Dec 2026, petterskerfving/spacemodeller#9): spatial containment and transform parenting join groups, with `SetContainer` and `SetParent`, and `container` and `parent` on `CreateEntity`. A child's transform is relative to its parent. See "Spatial containment and transform parenting" in the spec. No client uses them yet; the CLI takes them through `apply`.
- `Disconnect` and `MoveEntity` are in the core (11 Dec 2026, petterskerfving/spacemodeller#11), with `sm move`, `sm disconnect` and `sm delete` on the local CLI. `SetParent` no longer moves things. Assemblies are built (11 Dec 2026, on the "Assemblies" card): a unit is the parent of its parts, a shelf's pins are its children, and `sm move` moves the unit, or a shelf within it with its pins plugged into the holes where they land. The CLI example and the web view build the bookcase as an assembly; see "Assemblies" in the spec. The web view moves things too (11 Dec 2026, "Move in the web view" card): ↑/↓ moves a selected shelf one hole row with its pins, double-click selects the unit and the arrow keys move it along the floor; see "Move" under "First web view". It was added ahead of phase 2 as the main moment of the demo for the job application.
- The core can fork an editor (`editor.fork()`, 11 Dec 2026, "Fork an editor" card), and the authoring actions start from a fork instead of replaying the log. With six shelves, attach (run for every hover preview) went from 241 ms to 31 ms and move from 32 ms to 6 ms; in the browser each hover stalled about 480 ms more before. About 55 ms per hover remain with or without the fork, probably drawing the scene; not yet looked into. Undo still replays.
- Drag in the web view (11 Dec 2026, "Phase 3 exit: validate while dragging" card): press on the selection and drag. A shelf snaps to hole rows, a unit slides along the floor in 1 cm steps, a blue or red ghost shows before the drop whether the core accepts it, and the drop is one undo step. See "Drag" under "First web view". Measured in the browser pane: a row change costs under 4 ms of script, and the main thread stays idle. The slow frames there (about 70 ms apart even when idle) come from the pane's frame pacing, not the app, which probably also explains the 55 ms per hover noted earlier. To be confirmed in a normal browser.
- Two browsers edit one model (11 Dec 2026, "Two browsers edit one model" card, branch `feat/two-browsers`). The core's log is divided into labelled actions, and the core does undo and redo: the last action on the model, whoever made it, by appending entries that restore the state. A new package, `packages/server` (Hono), keeps each model's log in a JSON-lines file and broadcasts accepted actions with server-sent events. It knows no catalogs. The web view opens a shared model with `?model=<name>`: the first browser starts it with the demo scene, every user action is sent as one labelled batch, and a write built on an old log is taken in and worked out once more. New parts get ULIDs and labels such as "Shelf 2". Tested in two tabs of the browser pane: an attach in one showed in the other, and undo in the second took back the first one's shelf in both. See "Model server", "Shared model" and the core API notes in the spec.
- Not done on that card: optimistic updates (the view waits for the server, which is quick locally), login, and per-user undo (still an open question in the spec).
- The CLI works against the server (11 Dec 2026, "Add server-backed CLI model actions" card, merged 12 Dec 2026, petterskerfving/spacemodeller#19). With `--server <url>` or `SM_SERVER`, `<model>` is a model name on the server; without, a local file as before. Every action goes through an authoring session and is sent as one labelled action, logged as `cli`. New on both targets: `attach <model> <type> <target>`. New on the server only: `undo` and `redo`, refused on local files, which keep commands rather than actions. Entities and types are named by id or label, and `get` now shows `label (id)` for labelled parts. The protocol code moved from the web view into a new package, `packages/client`, shared by both clients, and the ULID maker moved into the core. Tried against a real server: CLI edits land in the shared log. A CLI attach appears live in an open browser's steps panel (checked 12 Dec 2026). See "CLI against the server" in the spec. A model left in `packages/server/data` survives restarts; delete its file to start over.
- The server stamps the log (12 Dec 2026, "Persist the log" card, merged 12 Dec 2026, petterskerfving/spacemodeller#21). Every entry it stores carries `at`, the server's time of acceptance, and `application` (`web` or `cli`), which each client now sends with its actions. `sm history --server` shows both in the action headings. The core's `LogEntry` has the two as optional fields it never sets. Logs stored earlier load unchanged. See "Every accepted action is stamped" in the spec. Not shown in the web view's steps panel yet (the owner chose the CLI history only).
- Next, decided with the owner on 11 Dec 2026 (branch `feat/dining`, spec only so far): a `dining` domain package with a table and chairs drawn from CC0 glTF assets (Kenney Furniture Kit), the first real assets with the bounding box as fallback. Chairs are placed in relation to the table (children of it, not mated) and leave its group when dragged far away; furniture stands free on the floor; parts use y up, front +z and origin at the bottom centre. See "Furniture domain: dining" and "Units and precision" in the spec. Nothing is built yet, and the owner does not want it built yet. Two new open questions came with it: what a room can change in a model placed in it (a kitchen island, a dining set's chairs), and which domains other domains may depend on (perhaps a stable base of the architecture domain).
- `docs/spec.md` is the source of truth; `CLAUDE.md` holds the ground rules and the routine for starting and ending a session with Claude.
- The backlog lives in Trello: https://trello.com/b/cHFih5hK/space-modeller (private). It was imported from `docs/Space Modeller - backlog for Trello (2026-12-01).md` with Trello's AI, which grouped some lines into one card; the board is the live backlog and the file is not kept in sync.

## Known gaps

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
SM_SERVER=http://localhost:8787 pnpm sm get demo   # the CLI on a model on the server
pnpm --filter @space-model/web dev   # the web view (actions come from packages/authoring)
pnpm server                          # the model server on :8787, for the Vite dev server's /?model=demo
pnpm start                           # builds the web view; one server on :8787 gives page and API
pnpm --filter @space-model/web build # static site in packages/web/dist
```

## Access

- Private GitHub repo; the local `main` branch is pushed to `origin`.
- Read access for the course goes through a fine-grained token limited to this one repo, read-only, short expiry. The token is never stored in the repo or in any file. Revoke it after the course.
