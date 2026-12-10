# Space Modeller

> **Draft for Petter to rewrite in his own words.**

Build a bookcase in the browser, one part at a time. Pick a part and the places where it fits light up. Click one and it snaps into place. The bill of materials and the list of what is still missing update as you go.

<!-- Add a GIF or screenshot from the demo video here. -->

## The problem

Tools for planning furniture, storage systems and rooms tend to tie what a thing *is* to how it is *drawn*. The shelf lives inside the 3D scene, the rules live inside the UI, and every new view or client (a text description, a 2D plan, an app, an AI agent) has to re-implement them. People also rarely know everything up front: they measure one wall, pick one shelf, and fill in the rest later. Most tools treat that as an error.

## The bet

**The information model comes first, and views are swappable.**

- One small core holds the model: parts, connectors, mates, groups, and behaviours such as "snap to the hole grid", "only compatible connectors mate" and "parts don't overlap".
- Every change is a command that goes through one pipeline. The CLI, the browser and later a server all send the same commands and get the same verdict.
- Views are projections of the model: text, bill of materials, a 3D scene. Adding one doesn't touch the core.
- An incomplete model is a valid model. What's missing is a computed status, not an error.

## What works today

- **Core** (`packages/core`): model, command pipeline with log, connectors and mates on a 32 mm hole lattice, behaviours, and projections for bill of materials, incomplete status and text. Pure TypeScript with no I/O, about 3,000 lines including tests.
- **Storage domain** (`packages/storage`): an invented shelving system as plain JSON data: side panels, shelf pins and shelves.
- **CLI** (`packages/cli`): build and describe a unit from the terminal.
- **Web view** (`packages/web`): the page above. It was built in a day on top of the core, which wasn't changed. Hovering previews a placement by running it through the core; clicking commits it; undo replays the history.
- About 100 unit tests, plus an end-to-end story test that assembles a bookcase. It was written before the core existed.

Not yet: saving in the browser, moving or deleting parts, a server, users. See [the roadmap](docs/spec.md#roadmap).

## What I learned

*(Petter: replace with your own. Some candidates from the history of this repo.)*

- Writing the spec first, and keeping it as the single source of truth, is what made working with AI tools productive. Every session starts from the same document, and decisions are written down instead of being remade.
- A test written against the API I wanted, before any code existed, kept the design honest.
- Treating "incomplete" as a status rather than an error changed the interaction. A shelf resting on two of its four pins is a normal state the UI can explain, not a failure.
- The separation held. The web view needed no change to the core. It did show three things the core should probably offer (a dry-run check, connector positions, and undo as a command); they are logged as open questions.

## Run it

Needs Node 22 and pnpm.

```bash
pnpm install
pnpm --filter @space-model/web dev    # open the printed localhost URL
```

Other commands:

```bash
pnpm test           # unit tests in all packages
pnpm test:story     # the end-to-end shelving story
pnpm sm --help      # the CLI
```

The design, decisions and open questions are in [docs/spec.md](docs/spec.md).
