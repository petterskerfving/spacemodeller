# The three intents, played through

A sketch, drafted 17 December 2026 after the architecture review (`docs/architecture-review.md`), to find the moments an entity's code is called at and to try the vocabulary on real cases. Like every sketch (ground rule 9) it is not truth: what the owner decides from it goes into `docs/spec.md`.

**Superseded in part** (17 Dec 2026): the moments below (gather, offer, leave, carry, after) were taken from today's landing code, not from an entity's life. The owner's direction since is components with lifecycle functions, called at events named by what happens to an entity (created, mated with, let go of, deleted), found as slices need them; see "Components with lifecycle functions" in the spec. The scenarios still stand as findings about today's code.

Words are those of "Vocabulary" in the spec: a **gesture** in a client gives an **intent** (place, transform, delete); `authoring` turns it into **commands**, which the core checks and applies as one **step**; **behaviours** are data on an entity or its type, whose code is called at set moments.

## The frame

### What a client gives

| Intent | The client gives | It gets back |
| --- | --- | --- |
| place | a catalog item; where it is asked to go (a ray from the pointer, or a point); a facing | a step, or a refusal with a code |
| transform | a selection; an offset, a turn, or both | a step, or a refusal |
| delete | a selection | a step, or a refusal |

Two more things describe the gesture, not the model, and so stay the client's to give: how finely it asks (a drag rounds to 1 cm, the arrow keys step 10 cm or 1 cm) and whether it asks to snap (a drag snaps into a set's free slot, the keys do not). A preview is the same call, drawn and not kept.

### What every intent does, and when an entity is called

Each intent runs the same generic code. At set moments it calls the code connected to the entities involved: by the behaviours they carry, or by components a domain gave them. Nothing chooses that code from a type, a category or a domain.

| Moment | When | Who answers | Exists today as |
| --- | --- | --- | --- |
| **create** | place only: what commands make the item | the catalog item: a type is one `CreateEntity`; a template a set and its members | `placeArticle` or `placeTemplate`, chosen by the web view |
| **gather** | what moves: the selection, what it carries, and what goes with it | the parent tree; release directions (data); behaviours that move more | `whatMoves`, `LandingAsk.with`, the web view's "raise the whole row" |
| **offer** | the places where all its needed connectors would mate, nearest first | generic, from connectors; plus behaviours of what moves (a row's seams) and of what is near (a set's free slot) | `landingsOf`, `LandingRules.landings`, `PlaceOffers.offers` |
| **leave** | what it lets go of on its way | generic `Disconnect`s; plus behaviours (a row closes up) | `LandingRules.leave`; the core's row reaction "leaving" |
| **carry** | the commands that put it at the place | generic `Connect`, `Slide`, `MoveEntity`; behaviours where more is needed | the landing's four branches; `carry` of a row's whole-row landings |
| **after** | what others do once it has landed | behaviours of what is near (a set lets go of an article that now stands on another table) | `PlaceOffers.after` |
| **adjust, validate, react** | for every command, in the core | the behaviours of the entities the command touches | the core's pipeline, as today |

The first six are moments of an intent, in `authoring`. The last row is the core's, and is called for every command whatever made it, so the server runs it too.

**Two of these hook shapes already exist.** `LandingRules` (offer, leave) is what a behaviour gives the landing, and `PlaceOffers` (offer, after) what a component gives it. What is missing is how they are connected: today `landing.ts` holds two fixed lists, `{ row: rowLanding }` and `{ template: setOffers }`. Under the owner's direction, a behaviour's definition carries its intent hooks beside `adjust`, `validate` and `react`, and whoever defines the behaviour, the core or a domain module, registers it. The landing then asks the behaviours the entities carry, and has no list to edit.

## The scenarios

Each scenario plays the three intents through, notes what differs from today, and ends with what it leaves open. "Today" is the web view unless it says the CLI.

### 1. A chair at a dining table

**Place a chair near a set.** create: one `CreateEntity` of the chair type. offer: the floor under the asked point (its bottom stands on a floor surface), and the set's free slot, offered by the set's `template` behaviour when the chair is within its join distance and of a category the slot takes. carry: the slot, mated as the set's member, or the floor. *Today* the web view chooses the slot itself (`slotNear`) before calling `placeArticle`, while a move gets the slot from the set's offer. Playing it through, both are the same offer.

**Place a whole set.** create: the set, its table and its chairs (the template filled). offer and carry: the set's members land as one: the table and chairs on the floor under them. *Today* `placeTemplate` does this by `standFreeOn`, apart from the landing.

**Drag a chair out and back.** gather: the chair. leave: it lets go of the floor. offer: the floor near the asked point, and its own slot while within the join distance. after: the set lets go of the chair once it is beyond the join distance. As today.

**Turn a chair in its slot.** transform with a turn. A chair in its slot turns only in quarter turns until pulled back (the spec). Who answers: the set's offer, given the turn. *Today* `turn` in `templates.ts` handles it, and the landing's offers drop the turn (`offeredTo` passes only `snap`).

**Delete a chair.** One `DeleteEntity`; the slot stays, empty, as the template says. **Delete the set:** the set and everything under it, which is generic (what a group holds goes with it). As today.

*Open:*
- Is creating a set a hook of the template, or does a template become a kind of type, so that create never asks which it is?
- The turn in a slot must reach the set's offer.

### 2. A base section in a row against a wall

**Place it near a wall.** create: one section. offer: the wall–floor junctions its back mates with, nearest first at any distance, since its back is `required: "when-available"`, and the seams of rows on them (the `row` behaviour's offer). carry: `Connect` to the junction, or into a seam, where the core's row reaction "opening" moves the parts beyond along. *Today* the web view asks `rowOf` and `needsALine`, refuses more than 1.5 m from any wall (`WALL_REACH`), and calls `placeInRunNear`. **Played through, a section placed 3 m from every wall goes to the nearest wall**, as a moved one already does (decided: placing is creating, then landing).

**Drag it along its row.** gather: the section. leave: its sides let go, and the row closes up (the core's "leaving" reaction). offer: places along the junction, and the row's reorder places. Past the wall's end the core refuses (`past-line-end`). As today.

**Raise a wall cabinet straight up.** The owner decided that straight up or down moves the whole row, while a drag well up or down takes one cabinet out. gather has to answer this: the `row` behaviour, asked about a move with no sideways part, gathers its row. *Today* the web view decides it (`shift`: `raise && runPartUp`), so `sm move --by 0,0.1,0` moves one cabinet.

**Turn a section on a wall.** Turned, its back cannot mate with the junction, so no place is found and it is refused as `not-turnable`, from the data alone. *Today* the web view refuses it itself ("stands with its back to its wall, so it does not turn").

**Delete a section in the middle.** One `DeleteEntity`. For the row to close up, the core's `row` behaviour must react to `DeleteEntity` as it does to `Disconnect`. That answers the open question "Should a row close up when a part is deleted by any path", and makes `removeRunPart`, `removeRun` and `removeFreeRunPart` unnecessary. *Today* the web view picks one of them by kind, and `sm delete` leaves the parts after it unplaced.

*Open:*
- Is "straight up gathers the whole row" a hook of the `row` behaviour at the gather moment? And how is "straight up" told from "well up", given that a drag rounds to 1 cm?

### 3. A hood over a stove

**Place a hood.** create: one hood. offer: its back on a wall surface (`required: true`) and its `stove` connector on a stove's line (`required: "when-available"`): while the model has a stove, only places over a stove satisfy both. **Played through, a hood placed on a wall across the room goes over the stove**, however far, as a moved one already does. *Today* placing holds it over a stove only within 30 cm (`hostFor` within `RUN_SNAP`).

**Move the stove.** The hood is mated with the stove's line, so the core places it with the stove. As today.

**Delete the stove.** One `DeleteEntity`; the hood's `stove` need is no longer available, and it stays on the wall by its back. Generic.

*Open:*
- Is the hood going to a stove across the room on placing what you want? The rule is the same as for moving.

### 4. A vase on a table

**Place a vase.** create: one vase. offer: the tops its required `bottom` mates with, nearest to the asked point. The ray matters here: the asked point should be where the ray first meets a surface the vase could stand on, or pointing at a table from above would ask for a point on the floor beneath it. *Today* `placeOnTop` takes the first top the ray meets, by a path of its own (`topAimedAt`), and the web view retries unsnapped after `off-the-surface`.

**Move the table.** The vase is the table's child, so it moves with it. **Drag the vase off the edge:** it stays at the edge, the nearest place on the top. As today.

**Delete the table.** What stands on it goes with it (decided earlier). Today that is `standingOn` in `remove`; generically, it is what the table holds that would otherwise be left without its required mate.

*Open:*
- For place, the asked point is where the ray first meets a surface the item can stand on: is that the rule for every item, a chair on a floor, a vase on a top, a cabinet on a wall?

### 5. A door in a wall

**Place a door.** *Today* the web view tells a door or window by its id or category (`isOpeningItem`), makes the opening's id, and calls architecture's `addOpening` with a position along the wall; the CLI has its own table of door types. Played through as the others: create: one door. offer: places on a wall surface, from a connector of the door that mates with an opening-taking surface the architecture module derives on each wall. carry: `Connect` along the surface. react: the architecture module cuts the hole, and a window joins its room's window group.

**Slide it along the wall.** offer: along the surface, kept within the wall's ends and apart from other openings, by architecture's validation as today.

**Delete it.** One `DeleteEntity`; architecture reacts by deleting the door it is matched with in a connected room. **Delete a wall:** architecture reacts by deleting its openings, their matches and its edges, which `removePlane` does by hand today.

*Decided* (the owner, 17 Dec 2026): doors and windows mate the walls, as wall cabinets do, instead of a domain component holding a position along the wall. Recorded in the spec.

### 6. Drawing a room

Decided: drawing is a client's way of creating a room, made of the same intents. A wall is created with its geometry, its two ends and its height, so placing a wall is create with no landing, and it meets the wall before it where an edge joins them. **Move a wall:** transform along its facing; the walls it meets follow, because their extents are derived from where planes meet. **Delete a wall:** see 5.

*Open:*
- Does a plane go through place at all, or only create? It has no required connectors, so offer gives nothing, and the landing would leave it where it was asked to be. That may be the answer.
- Is joining two walls (an edge) a connect between them, or a domain component as today?

## What the play-through shows

1. **The moments exist, but only for moving.** offer, leave and after are hooks already (`LandingRules`, `PlaceOffers`). What is new is create (for place), gather as a hook, and the core's reactions to `DeleteEntity` (for delete). And all of them would be connected through the behaviours an entity carries, not two lists in `landing.ts`.
2. **Delete becomes generic** once behaviours react to `DeleteEntity`: a row closes up, and architecture deletes what a wall or door leaves behind. Every client then calls one delete.
3. **Turning needs no client rules.** Where the data cannot mate turned, the turn is refused from the data.
4. **Placing changes what users see in three places**, all from "creating, then landing": a section far from a wall goes to the nearest wall; a hood goes to a stove however far; a chair's slot is chosen by the set's offer, not by the web view.
5. **A furniture domain needs no code in any scenario here.** The row, the set and the floor are generic behaviours and data. Architecture brings code, as it does today, for holes, window groups and matched doors.

## Questions for the owner

1. Are these the moments: create, gather, offer, leave, carry, after, and the core's adjust, validate and react? Are any missing, or any you would not have?
2. Should a behaviour's definition carry its intent hooks beside its command hooks, registered by the core or a domain module, so that `landing.ts` keeps no lists?
3. For place, is the asked point where the ray first meets a surface the item can stand on? *Answered (the owner, 18 Dec 2026): yes; a client gives a ray, or a point. See "The place intent" in the spec.*
4. Are the three changes placing brings (the section, the hood, the chair's slot) what you want?
5. ~~Should openings become mates on a wall surface?~~ Yes: doors and windows mate the walls (the owner, 17 Dec 2026).
6. Should "straight up moves the whole row" be the `row` behaviour's answer at gather?
