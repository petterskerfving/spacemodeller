# Space model platform

Monorepo (pnpm workspaces, TypeScript strict, Vitest, Biome, Node 22 LTS).
Packages: `core`, `authoring` (actions turned into commands, shared by clients), `interaction` (one person's selection and palette in one client, beside `authoring`, with RxJS; reused by every 3D client, not the CLI), `storage` (assembly domain), `dining` (furniture domain: tables, chairs, benches, stools, dining set templates and their glTF assets), `living` (furniture domain: the lounge template and its glTF assets), `kitchen` (furniture domain: base kitchen sections that line up along walls, and their glTF assets), `legs` (furniture domain: legs that units such as wall cabinets stand on, their glTF assets and the behaviour that keeps them right), `accessories` (furniture domain: things that stand on the top of a table or a kitchen base section, and their glTF assets), `architecture` (rooms: spaces, the planes that bound them and the edges where planes meet, as a domain module), `products` (the products SDK clients use to reach catalogs and assets, and publishing them as static files; the only package clients may reach domains through), `server` (keeps each model's log), `client` (talks to the server, shared by clients), `cli`, `web`. More follow per the roadmap.

## Ground rules

1. `docs/spec.md` is the source of truth. When a decision changes, update the spec in the same change.
2. `core` and `authoring` never import from a domain package (`storage`, later `architecture`). Dependencies point towards `core` only.
3. Commands are the only way to change a model. No other code path mutates model state.
4. Behaviours and authoring actions are pure and deterministic: same inputs, same outputs, no clocks, randomness or I/O.
5. Every change comes with tests. They live in the package's `test` directory, never among the sources in `src`.
6. Ask before choosing anything the spec does not cover. Do not decide silently; record the answer in the spec.
7. Follow "Principles for structuring the code" in the spec's Architecture section: never branch on what a thing is (its type, domain, or whether it is a reference) to decide what it does; it follows from its connectors, components and behaviours. If a change seems to need such a branch, stop and raise it instead of adding it.
8. `docs/external-reference/` holds other systems' specs (e.g. OFML) for study only. It never describes this system and is never a source of requirements.
9. Sketches of how the code runs, such as `docs/drag-sequence.md`, are not truth: the spec and the code are. A change that makes the code deviate from a sketch says so in its pull request, naming the deviation, and either updates the sketch in the same change or raises it with the owner. A sketch never stops a change.

## Commands

- `pnpm test` runs unit tests in all packages.
- `pnpm test:story` runs the end-to-end story tests (the phase 1 exit criterion).
- `pnpm sm <command>` runs the CLI (`new`, `apply`, `get`, `history`, `attach`, `place`, `add`, `pick`, `move`, `disconnect`, `delete`, `undo`, `redo`, `models`, `delete-model`, and for rooms `space`, `wall`, `join`, `opening`, `connect`) on a local model file, or with `--server <url>` (or `SM_SERVER`) on a model on the server; see the spec.
- `pnpm typecheck`, `pnpm lint`, `pnpm format`.

## Working with Claude

Chats are disposable; the repo and the board are the shared memory. Anything that should outlive a session goes into a file or a card, never only into a chat.

| What | Where |
| --- | --- |
| Decisions and open questions | `docs/spec.md` |
| How to work in this repo | this file |
| Current state and what is next | `Handover.md` |
| Backlog and status | Trello: https://trello.com/b/cHFih5hK/space-modeller |
| Ideas not yet decided | a card in the Open questions list |

### Starting a session

- A session works on one card: one branch, one pull request. Name the card at the start.
- When unsure of the state, catch up from `Handover.md`, the board and `git log` before changing anything.
- Run `pnpm test` and `pnpm test:story` before the first change, so a later failure is known to be new.

### Ending a session

Before the session ends, or as part of the pull request:

1. Write anything decided into `docs/spec.md`, and anything left undecided into its open questions.
2. Update `Handover.md` if the state or the next step changed.
3. Update the board: move the card being worked on (to Done once its pull request is merged), and comment on it with the pull request link. Ask before any other change to the board, such as creating, renaming or archiving cards.
