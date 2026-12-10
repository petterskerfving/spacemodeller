# Handover

2 Dec 2026 · state of Space Modeller before the Crisp course "Avancerad AI för produktägare & produktchefer" (Stockholm, 3–4 Dec).

## Where things stand

- Phase 1 (core, storage domain with the demo-shelf catalog, CLI on local files) is built and tested. All tests passed on 2 Dec 2026, including the end-to-end shelving story.
- Next is phase 2: server, Postgres, HTTP API with OpenAPI, and a read-only 3D viewer.
- `docs/spec.md` is the source of truth; `CLAUDE.md` holds the ground rules and the routine for starting and ending a session with Claude.
- The backlog lives in Trello: https://trello.com/b/cHFih5hK/space-modeller (private). It was imported from `docs/Space Modeller - backlog for Trello (2026-12-01).md` with Trello's AI, which grouped some lines into one card; the board is the live backlog and the file is not kept in sync.

## Known gaps

- The spec's phase 1 roadmap lists the three hierarchies, but only logical membership (groups) is built. Spatial containment and transform parenting are a card in Now; the spec still needs updating to match.
- The open question Fastify or Hono blocks the HTTP API card.
- Decided 2 Dec 2026: the CLI is imperative first (one action per command against a stored model). The declarative model file is deferred. Phase 2 needs the core commands Disconnect, MoveEntity and DeleteEntity.

## How to run

```
nvm use            # Node 22
pnpm install
pnpm test          # unit tests
pnpm test:story    # phase 1 exit criterion
pnpm sm get <model> -o text
```

## Access

- Private GitHub repo; the local `main` branch is pushed to `origin`.
- Read access for the course goes through a fine-grained token limited to this one repo, read-only, short expiry. The token is never stored in the repo or in any file. Revoke it after the course.
