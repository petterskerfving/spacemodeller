# Handover

10 Dec 2026 · state of Space Modeller after the first web view (branch `feat/web-view`, to be reviewed on 11 Dec).

## Where things stand

- Phase 1 (core, storage domain with the demo-shelf catalog, CLI on local files) is built and tested. All tests passed on 2 Dec 2026, including the end-to-end shelving story.
- A first web view, `packages/web`, builds the demo shelf in 3D in the browser on top of the unchanged core: a palette whose compatible connectors light up, snapping, a hover preview through the pipeline, bill of materials, incomplete list and undo. Decisions are in the spec under "First web view"; four questions it raised are at the end of the open questions (a dry-run check, connector positions, undo as a command, which way is the front of a part).
- Material for the job application of 11 Dec: `README.md` (a draft for Petter to rewrite) and `docs/demo-shot-list.md` (a 90-second recording).
- A new package, `packages/authoring` (10 Dec 2026, branch `feat/supporting-parts`), turns actions into core commands so clients share them: attach, delete, undo, ids, and supporting parts. Adding a shelf now brings its four pins in one gesture, and deleting it takes them away; see "Authoring layer" and "Supporting parts come with the part" in the spec. Trello card: Web view: add a part with its supporting parts in one gesture.
- Next is phase 2: server, Postgres, HTTP API with OpenAPI. The web view is its first client.
- `docs/spec.md` is the source of truth; `CLAUDE.md` holds the ground rules and the routine for starting and ending a session with Claude.
- The backlog lives in Trello: https://trello.com/b/cHFih5hK/space-modeller (private). It was imported from `docs/Space Modeller - backlog for Trello (2026-12-01).md` with Trello's AI, which grouped some lines into one card; the board is the live backlog and the file is not kept in sync.

## Known gaps

- The spec's phase 1 roadmap lists the three hierarchies, but only logical membership (groups) is built. Spatial containment and transform parenting are a card in Now; the spec still needs updating to match.
- The open question Fastify or Hono blocks the HTTP API card.
- Decided 2 Dec 2026: the CLI is imperative first (one action per command against a stored model). The declarative model file is deferred. Phase 2 needs the core commands Disconnect and MoveEntity; DeleteEntity was added on 10 Dec 2026, with select and Backspace in the web view.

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
