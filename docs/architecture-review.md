# Architecture review, 17 December 2026

How the code measures up against its own rules: the spec's "Principles for structuring the code" and the ground rules in CLAUDE.md. It was asked for by the owner after slice 17 of "One move for everything", starting from the open question "Separate what dragging does from what the CLI and web share". This is a review, not a decision: what is decided goes into `docs/spec.md`, and the slices into cards.

## In short

The outer rules hold. Dependencies point towards `core`, `core` and `authoring` import no domain, clients reach domains only through `products`, every change is a command, and the server re-runs the core on every write.

The problems sit in three places:

1. **Between the clients and `authoring`, intents are not finished in `authoring`.** The web decides how a thing is placed, deleted and turned, and what shape a move takes, by asking what the thing is. The CLI decides some of the same things differently, and cannot place furniture at all. A third client would have to copy the web.
2. **Inside `authoring`, one mechanism per kind of thing has survived next to the general one.** Placing is six actions picked by kind; the landing has four ways to carry out a place, plus a "move as asked" path and `moveTogether`; making the ground, finding a connector to mate with, and "pin, move, stand again" each exist two to four times. Several helpers the generic code calls still ask what a thing is.
3. **At the domain boundary, the core's interface to domains grows one hook per floor feature**, and behaviours are closed lists, so a domain cannot bring a behaviour of its own.

A fourth finding frames all three: **the furniture domains hold almost no code** (kitchen 39 lines, dining 235), while `authoring` holds 11,900 lines, among them `runs.ts` (rows, 3,636 lines), `templates.ts` (sets, 1,611) and `tops.ts` (767). That is by design where the code is general, rows of anything and sets of anything, but it is where the domain knowledge went.

"Separate what dragging does from what the CLI and web share" is the right start, but it is larger than dragging: it is finishing the intents (place, move, turn, delete) as one authoring action each, so a client only turns a gesture into an intent.

## How it was done

1. The spec's principles and the ground rules, turned into questions (below, "The rules as checks").
2. Measurements: sizes, change frequency, packages touched per pull request, imports, where tests live.
3. Traces of real actions through every layer, five in parallel: dragging and the arrow keys; placing from the palette; what the CLI and the web share; the boundary between `core`, `authoring` and the domains, judged by imagined changes; the inside of the landing. Their main claims were checked against the code.
4. This map: each problem with its evidence, the rule it breaks, what it costs, and a slice that would fix it.

## The rules as checks

| # | Rule (spec, CLAUDE.md) | Question asked of the code |
| --- | --- | --- |
| P1 | Never ask what a thing is to decide what it does | Does anything branch on a type id, a category, a domain, or "is a run part / reference / ground / set"? |
| P2 | A special case is a behaviour the entity carries | Is a special case a behaviour run by generic code, or a branch in it? |
| P3 | Constraints live in the data and the core enforces them | Is a limit (a reach, a tolerance, "never stands free") written outside the data and the core? |
| P4 | One action per intent, whatever the gesture | Do drag, keys, palette and CLI reach the same action with the same arguments? |
| P5 | Clients present, authoring decides, the core enforces | Does a client decide something about the model? |
| R2 | Dependencies point towards `core` | Does an import point the wrong way? |
| R3 | Commands are the only way to change a model | Does anything change a model but by commands? |

## Measurements

**Size** (source lines, without tests): `authoring` 11,943; `web` 7,724; `core` 6,522; `architecture` 4,154; `cli` 1,710; `client` 800; `server` 562; `products` 292; `dining` 235; `accessories` 43; `kitchen` 39; `living` 37; `storage` 17.

**Largest files:** `web/App.tsx` 3,740; `authoring/runs.ts` 3,636; `authoring/templates.ts` 1,611; `authoring/landing.ts` 1,611; `cli/cli.ts` 1,176; `web/session.ts` 1,156; `web/Viewport.tsx` 1,144; `core/commands.ts` 1,131.

**Most changed** (source files in the last 300 commits): `web/App.tsx` 78; `web/session.ts` 63; `authoring/index.ts` 49; `core/api.ts` 45; `authoring/runs.ts` 38; `core/commands.ts` 35; `authoring/templates.ts` 33. The two web files that hold the client's model decisions change most of all.

**Packages touched per pull request** (last 40 merged): most touch 2 to 4. `authoring` and `web` change together in 24 of the 40; `authoring` and `core` in 15; `core` and `web` in 14. A change to an authoring action usually needs a change in the web, which is the sign of decisions split between them.

**Imports:** as the rules want. `authoring` imports only `core`; `web` and `cli` reach domains only through `products` and `products/modules`. One thing to note: `products/modules` re-exports all of `architecture` (`export *`), so clients call architecture's own actions directly, a second layer turning intents into commands, beside `authoring`.

**Inside `authoring`**: four pairs of modules import each other (`landing`–`runs`, `landing`–`templates`, `session`–`templates`, `session`–`tops`). `landing.ts` imports eleven other modules; the generic landing knows the row and the set by name (`{ row: rowLanding }`, `{ template: setOffers }`).

**Where tests live:** `web/src/kitchen.test.ts` (963 lines) tests rows only through web functions (161 calls of `shift`, `dragAxis` and the like, none of authoring's); `templates.test.ts` likewise. Behaviour that a CLI or another client also needs is tested only through the web.

## The problem map

Ranked by what they cost: how often they bite, and how much a change has to touch. "Rules" names what each breaks.

| # | Problem | Evidence | Rules | Cost |
| --- | --- | --- | --- | --- |
| 1 | **Placing is decided in the web, one mechanism per kind, and never uses the landing.** `placeOnFloorAt` asks in turn: an opening? stands on tops? a row part? needs a line? a template? else an article, and calls one of six actions. The CLI has no place command; a new client would copy all of it, including the 1 cm grid, `WALL_REACH`, the slot choice and the accessory retry. | `web/session.ts:694–792`, `:704` `standsOnTops`, `:733` `rowOf`, `:775` `templates.has`, `:827` `WALL_REACH = 1.5` | P1, P4, P5, P3 | High: every new kind of thing, and every client |
| 2 | **Placing and moving can disagree about the same spot.** A section more than 1.5 m from a wall is refused when placed but goes to the nearest wall when moved; a hood is held over a stove within 30 cm when placed, preferred over any stove when moved; an accessory takes the first top the ray meets when placed, the nearest place when moved. | `web/session.ts:771`; `runs.ts:999`; `tops.ts:224` against `landing.ts` | P4 | High: users see it |
| 3 | **Delete, turn and the shape of a move are routed by kind in each client, differently.** Delete: the web picks among six actions by kind; `sm delete` among five, never the row's, so a row does not close up. Turn: the web picks `turnFree` or `turn` and refuses a row part itself; the CLI turns by the landing. Move: the web raises a whole row when a part is raised, passes a 1 cm step and snaps while dragging; the CLI does none of that. | `App.tsx:2605–2650`, `cli.ts:841–852`; `App.tsx:2276–2304`; `web/session.ts:911–955` | P1, P4, P5 | High: the CLI and web already differ |
| 4 | **The landing has accreted a branch per slice.** `landed` is 384 lines with four ways to carry out a place (a behaviour's, a pose, a member's, its own connector) plus the "move as asked" path and `moveTogether`; each slice added one and none was folded back. Six responsibilities are mixed: what is needed, where it could go, carrying it out, making the ground, accepting a result, and wording. | `landing.ts:1203–1586`; history: 374 lines at first, 21 commits, mostly added | P2 | Medium–high: every change to moving lands here, and review fixes add special lines |
| 5 | **The same job is done two to four times in `authoring`.** "Pin, move, stand on what is under it": `session.ts` `move`, the landing's as-asked path, its member branch, `moveTogether`. "Find a compatible connector and mate": `landingsOf`, `fitOn`, `plug`, with tolerances of "nearest", 1 mm and 1e-3. Making the ground ahead: `groundAhead` and `groundOn`, with different tests. Facing on a level surface: `yawKeeping`, `yawOn`, `floorConnect`. | `session.ts:943–961`, `landing.ts:1280–1303`, `:1406–1425`, `:1002–1083`; `references.ts:116–187`, `assembly.ts:245–281`; `landing.ts:1170`, `ground.ts:527` | P3, P4 | Medium: they drift, as the review findings of slices 15–17 showed |
| 6 | **Helpers the generic code calls still ask what a thing is.** `heldBy`: an article is "a type with categories"; `isGroup`: "members and no type"; `topOf` skips grounds by `isGround`; `metByRow` inside the generic `openIn`. So "the landing no longer asks `isGround`" is true of `landing.ts` only. | `assembly.ts:43`, `ground.ts:117–120`, `tops.ts:109`, `landing.ts:441` | P1 | Medium: blocks surface kinds and new kinds of grouping |
| 7 | **Limits and rules written in code, not data.** `STAND_IN_REACH = 0.3`; `WALL_REACH = 1.5` in the web; "a wall cabinet never stands free" checked in the web and again in `runs.ts`; the opening hit test uses a drawing constant for wall height; a stand-in's early return; a migration of pre-15-Dec models inside the move. | `landing.ts:511`, `:1500–1506`, `:1518–1534`; `web/session.ts:757`, `runs.ts:3197`; `web/session.ts:668` | P3 | Medium |
| 8 | **Preview is not always the action drawn.** A refused placement's red ghost is computed by placing again in an empty session without the ray, so a refused section shows standing free, an upper-storey part shows at height 0, and accessories, wall parts and openings show none. The move ghost draws side effects live only for rows and references. | `web/session.ts:841–845`; `App.tsx:874–878` | P4, P1 | Low–medium |
| 9 | **What can move, and along what, is decided in the web from what a thing is.** `dragAxis` and `movesOnFloor` ask `topOf`, `isRunPart`, `runPartUp`, `hostOf`, members, `standsFree`; keys and drag then disagree for shelves (keys refuse sideways, a drag can take it to another bay). | `web/session.ts:853–861`, `:1027–1060`; `App.tsx:2213–2226` | P1, P4, P5 | Medium |
| 10 | **Openings and doors are told apart by id and category, two ways.** The web: `id === WINDOW_ITEM` or category `door`; the CLI: a table of `door@1`, `door-glass@1`, `doorway@1`, pinned to version 1. The web makes opening ids. | `web/session.ts:648–652`, `cli.ts:480`, `scene.ts:641` | P1, P5 | Low–medium |
| 11 | **Dead and copied code.** `nudge` (a second move, by the old action, only tests call it); `rowRange`'s limits never read and a stale comment saying rows stop at the lattice ends; web copies of authoring helpers (`turn` = `rotateY`, `assemblyOf` ≈ `assemblyAt`); the CLI's `rotateAbout` ≈ `relativeTo` and `asAction` ≈ `act`; two functions named `regroundOn`. | `web/session.ts:592`, `:539–577`, `:1065`, `:579`, `:517`; `cli.ts:275`, `:793`; `session.ts:789` | P4 | Low, but they mislead |
| 12 | **Tests of shared behaviour sit in the web.** Rows, sets and floors are tested mostly through web functions, so moving that logic to `authoring` means moving tests, and the CLI has none of that coverage. | `web/src/kitchen.test.ts`, `templates.test.ts`, `floors.test.ts` | P5 | Medium: it makes problems 1, 3 and 9 more costly to fix |
| 13 | **The domain hooks grow one per floor feature.** Of the ten members of `DomainModule`, five have one implementer, architecture, and four of them arrived in three days with one feature each: `ground` and `isGround` (standing on a room's floor), `makeGround` (the world's floor), `covers` (the landing without `isGround`), plus `together` (connecting rooms). Each removal of a "what is it" check so far added a tailored hook instead of generalising through data. | `core/api.ts:578–600`; `architecture/module.ts:420–424` | P1, P2 | Medium: the core's interface grows with every floor rule |
| 14 | **Which connector kinds mate is worked out in three places.** The core's compatibility behaviour, authoring's `compatibleKinds`, and the row's own `mates`. A kind hierarchy (surface kinds) would have to change all three, and they can drift. | `core/behaviours/connector-compatibility.ts:21`, `authoring/connectors.ts:73`, `runs.ts:664` | P3 | Medium: blocks surface kinds |
| 15 | **Behaviours are closed lists, and furniture domains cannot bring code.** The landing knows `{ row: rowLanding }` and `{ template: setOffers }`; the core's built-in behaviours are four. Furniture domains are catalogs, not modules. A new behaviour (a sliding door's stops, a wardrobe's clearance) means editing `core` or `authoring`, not the domain. | `landing.ts:181`, `:304`; `core/behaviours/index.ts:35` | P2 | Medium: decides whether domains can be developed apart (the open card on the interface between a domain and its clients) |
| 16 | **A single part on a wall has no way to be placed.** Walls are offered only to row parts (`rowOf`) when placing, so a mirror would have to be faked as a one-part row. Whether the landing moves such a part is unverified. | `web/session.ts:733` | P1, P4 | Low today, high for a bathroom domain |

## Imagined changes, and what they would touch

| Change | What it touches today |
| --- | --- |
| A bathroom domain (wall-hung basin cabinets in a row, a bathtub, a mirror) | Cabinets and bathtub: data only, reusing the row behaviour and the floor kind. The mirror: no way to place it (problem 16). "Only on a bathroom floor": surface kinds. A web hint names "a table or a kitchen counter". |
| A sliding door on a rail, a wardrobe needing space in front | The rail and the held door are probably data (unverified). Stops along the rail: a new behaviour, so `core` and `authoring` (problem 15). Dragging along a line: a new drag axis in the web. Clearance: a new catalog field and a change to no-overlap in `core`, which allows one box per type. |
| Surface kinds replacing `isGround` | A parent on `ConnectorKind`, its parsing and reinstall check in `core`; the three compatibility places (problem 14); `isGround` out of the core's interface, architecture, and nine call sites in `authoring` (the spec's count of 20 is now 9); a root kind for the world's floor; the catalogs that name `floor-surface`; the landing's ranking where two surfaces coincide. |
| A native iOS client doing what the web does | Core, authoring, client and products can be shared if the app runs JavaScript. To copy or move first: `shift`, `placeOnFloorAt`, `dragAxis`, `movesOnFloor` from `web/session.ts`; delete and turn routing and status texts from `App.tsx`; `selection.ts`. This is problems 1, 3 and 9 again. |


## What holds

- The dependency rules (R2) and "commands only" (R3) hold everywhere checked.
- The server re-runs the core on every write; `packages/client` is transport only.
- Dragging and the arrow keys already reach the same action (`shift` then `land`), and the drag ghost is that action's result drawn.
- The behaviour mechanism the spec asks for exists and works (`LandingRules`, `PlaceOffers`, the core's `row` behaviour); the problem is that it is not used everywhere, not that it is missing.

## A way through, in slices

Each could be a card; the order is a proposal for the owner.

1. **One shared intent layer in `authoring`: `place`, `move`, `turn`, `delete`.** Move the decisions the web makes before calling an action (problems 1, 3, 9) into `authoring`, behind one function per intent that a client calls with a gesture's result (a point, a ray, a distance, a selection). Each kind's difference becomes a behaviour's rule or data, not a branch in the dispatcher. Start with `delete` and `turn`, the smallest, then `move` (the whole-row raise, the step), then `place`. The CLI and the web then call the same four; the web keeps the plane, the step per key, snapping while dragging and the ghost.
2. **Placing is landing a new thing.** Place = create the thing where the pointer is, then land it (problem 2), so placing and moving agree and the six place actions fold into the landing's rules.
3. **Take the landing apart by responsibility** (problem 4): needs, candidates, carrying out, ground, acceptance, wording. One way to carry out a place, with the four branches as rules. Fold "pin, move, stand again" and the three connector searches into one each (problem 5).
4. **Retire the "what is it" helpers** (problem 6) and the limits in code (problem 7): surface kinds for `isGround` and `topOf`, with compatibility worked out in one place (problem 14) and the floor hooks folded back into data where they can be (problem 13); `heldBy` and `isGroup` from components or behaviours; reaches as connector data.
5. **Open the behaviour lists** (problem 15): behaviours and their landing rules registered, not listed in `landing.ts`, so a domain can bring its own. This is the open card "The interface between a domain and its clients", and is worth deciding before slice 4 adds more hooks.
6. **Tidy up** (problems 10, 11): openings by data, dead and copied code removed. Small, and can ride along with the slices above.
7. **Tests follow the logic** (problem 12): each slice moves the tests of what it moves into `authoring`.

## The owner's answers, 17 December 2026

Given as comments in the pull request; recorded in `docs/spec.md` under the open question "Three intents, and where behaviour code lives".

- **Intents:** three, not four: place, transform (a move, a turn, or both at once) and delete.
- **Placing:** creating, then landing. "Sounds reasonable."
- **Architecture's actions:** the same intents as for other parts. Rooms' planes and openings are different entities, but they carry components such as connectors, lines and surfaces all the same.
- **Domains and code:** the biggest open question. The owner sees it as reactive: domains attach their code to the entity types it concerns, and the entity is called at set moments of its life, like a React component's lifecycle functions, rather than everything being driven from outside the model. Next is to play through the basic scenarios to put the basic mechanisms in place, the same way for all.
- **Order:** the intents first, then the landing; and settle a clear vocabulary.
- **Domains and code, further** (a later answer): furniture domains avoid code but may bring it when needed; `authoring` never picks code by an entity's type or domain, and the domain connects the right code to the entity or its type.

## The questions as asked

- Is "one function per intent in `authoring`" (place, move, turn, delete) the shape you want, with the client giving a point, a ray, a distance or a selection? It answers the open card "Separate what dragging does from what the CLI and web share".
- Should placing become "create, then land" (slice 2), even where it changes what happens today, for example a section placed far from a wall going to the nearest wall instead of being refused?
- Where should architecture's actions sit: kept as a second intent layer reached through `products/modules`, or behind the same intent functions?
- Should domains be able to bring code (behaviours, landing rules), or stay data with all behaviour in `core` and `authoring`? Problems 13 and 15 turn on it.
- In what order: intents first (visible to users and to the CLI), or the landing's inside first (cheaper to change later)?
