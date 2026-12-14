# Space Modeller

> **Draft for Petter to rewrite in his own words.**

Plan a room in the browser. Draw its walls corner by corner, then furnish it: line kitchen sections up along a wall, place a bookcase and add shelves one at a time, or drop a whole dining set or lounge on the floor. Pick a part and the places where it fits light up; click one and it snaps into place. Open the same model in a second browser, or from the command line, and every change shows in both.

<!-- Add a GIF or screenshot from the demo video here. -->

## The problem

Tools for planning furniture, storage systems and rooms tend to tie what a thing *is* to how it is *drawn*. The shelf lives inside the 3D scene, the rules live inside the UI, and every new view or client (a text description, a 2D plan, an app, an AI agent) has to re-implement them. People also rarely know everything up front: they measure one wall, pick one shelf, and fill in the rest later. Most tools treat that as an error.

## The bet

**The information model comes first, and views are swappable.**

- One small core holds the model: parts, connectors, mates, groups, and behaviours such as "snap to the hole grid", "only compatible connectors mate" and "parts don't overlap".
- Every change is a command that goes through one pipeline. The CLI, the browser and the server all send the same commands and get the same verdict.
- Views are projections of the model: text, bill of materials, a 3D scene. Adding one doesn't touch the core.
- Domains (storage, furniture, kitchens, rooms) are data and plug-in modules, not changes to the core.
- An incomplete model is a valid model. What's missing is a computed status, not an error.

## What works today

**In the browser** (`packages/web`)

- Draw a room wall by wall, with square corners by default; move or delete a wall and read its length in the status line.
- Line kitchen sections (cabinets, drawers, a sink, stoves, a fridge) up along a wall. They snap into rows, turn round corners, stop at a wall's end and follow it when the wall moves. Drag a section to reorder its row or into another row, which opens to make room. With no room drawn, rows stand on the floor.
- Place a bookcase and add shelves; each shelf brings its four pins, and the parts it fits light up as you hover.
- Place dining sets (four variants) and a lounge as templates, or single chairs, tables, benches and stools drawn from glTF models.
- Drag a chair out of a set or into another, replace every chair of a set at once, turn a set or an article, or break a set up into free pieces.
- Drag and arrow-key moves are checked by the core before the drop: a blue ghost fits, a red one doesn't.
- Undo and redo, a steps panel, a bill of materials, and a list of what is still missing.
- With `?model=<name>`, several browsers edit one model on the server. Changes show at once and are confirmed by the server; a change another user made impossible is taken back with a message.

**Underneath**

| Package | What it does |
| --- | --- |
| `core` | The model, the command pipeline and its log, connectors and mates (points on a 32 mm hole lattice and lines along walls), three hierarchies (groups, containment, parenting), behaviours, templates, domain modules, undo and redo, and projections for bill of materials, incomplete status and text. Pure TypeScript, no I/O. |
| `authoring` | Turns user actions (attach, move, drag, turn, replace, delete…) into commands, so every client behaves the same. Rows along a line are generic here, for any type that declares them. |
| `storage`, `dining`, `living`, `kitchen` | Catalogs as plain JSON: an invented shelving system with a bookcase template, dining furniture and sets, a lounge, and kitchen base sections that line up along walls, with their glTF assets. |
| `architecture` | Rooms as a domain module: spaces, the planes that bound them and the edges where planes meet. |
| `products` | The SDK clients use to load catalogs and assets, and to publish them as static, content-hashed files a CDN could serve. |
| `server` | A Hono server that keeps each model's log and broadcasts accepted actions to open viewers. |
| `client` | The protocol shared by the web view and the CLI, including the queue of pending changes. |
| `cli` | Build and inspect models from the terminal, on a local file or on the server. |

About 720 unit tests, plus an end-to-end story test that assembles a bookcase. The story was written before the core existed.

Not yet: login and access rights, storage in a database, wall cabinets and corner kitchen parts, shelving mounted on a wall, water points, connecting rooms, a 2D plan, continuing a room drawing after stopping, and multi-select. See [the roadmap](docs/spec.md#roadmap) and the open questions in the spec.

## What I learned

*(Petter: replace with your own. Some candidates from the history of this repo.)*

- Writing the spec first, and keeping it as the single source of truth, is what made working with AI tools productive. Every session starts from the same document, and decisions are written down instead of being remade.
- A test written against the API I wanted, before any code existed, kept the design honest.
- Treating "incomplete" as a status rather than an error changed the interaction. A shelf resting on two of its four pins is a normal state the UI can explain, not a failure.
- The separation held. The first web view needed no change to the core. The questions it raised (a dry-run check, undo as a command) were written down and later answered in the core: `fork()` for trying a change, and undo and redo as actions in the log.
- New domains came as data. The dining sets, the lounge and the bookcase are templates in catalog files, and rooms arrived as a module, without the core knowing about furniture or walls. Kitchen sections stand on a wall by naming the wall's connector kind, so the kitchen package doesn't depend on rooms.

## Run it

Needs Node 22 and pnpm.

```bash
pnpm install
pnpm --filter @space-model/web dev    # the web view on its own; open the printed localhost URL
```

To share a model between browsers and the CLI, start the server as well and open `/?model=<name>`:

```bash
pnpm server                                        # the model server on :8787
SM_SERVER=http://localhost:8787 pnpm sm get demo   # the CLI on a model on the server
pnpm start                                         # or: build the web view and serve page and API together on :8787
```

Other commands:

```bash
pnpm test           # unit tests in all packages
pnpm test:story     # the end-to-end shelving story
pnpm sm --help      # the CLI
```

The design, decisions and open questions are in [docs/spec.md](docs/spec.md). The current state and next step are in [Handover.md](Handover.md).
