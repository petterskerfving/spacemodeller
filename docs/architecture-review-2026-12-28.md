# Architecture review, 28 December 2026

The review of 17 December (`docs/architecture-review.md`) repeated on today's code, main at 760fc3d, 138 commits later. This is a review, not a decision: what is decided goes into `docs/spec.md`, and the slices into cards.

## In short

- **The main recommendation was carried out, and it worked.** Place, transform and delete are one function each in `authoring`, shared by the web and the CLI. Domains can bring their own behaviours, and three do.
- **Of the 16 problems, 6 are fixed, 4 partly, 3 remain and 3 are worse.** What got worse is the inside of the landing, the number of places that work out which connectors mate, and the number of hooks only architecture uses.
- **This time there are also bugs users can meet.** Eight are listed first below. One, a freeze of several seconds when a dining set was clicked with a kitchen in the model, was fixed the same day (petterskerfving/spacemodeller#176), and so were the undo that could remove another user's work, the saved step reported as lost, and the new window that jumped to the opposite wall.

## How it was done

As the first time: the same seven checks (P1–P5, R2, R3), the same measurements, and the same five traces in parallel, each also asked what became of the earlier problems. The main claims were then checked against a separate copy of the committed code. The evidence column uses three words:

- **reproduced:** run again after the traces, with the result seen;
- **run in a trace:** run by one trace, not repeated;
- **read:** from the code only.

Nothing was tested in a browser. File and line numbers are for 760fc3d. The legs work under way in the checkout is not covered, except where noted.

## Measurements

| Source lines, without tests | 17 Dec | 28 Dec |
| --- | --- | --- |
| `authoring` | 11,943 | 14,769 |
| `core` | 6,407 | 9,134 |
| `web` | 7,713 | 8,616 |
| `architecture` | 4,154 | 4,921 |
| `cli` | 1,710 | 2,086 |
| `interaction` | – | 903 |
| `client` | 800 | 901 |
| `dining` | 235 | 375 |
| `kitchen` | 39 | 363 |
| `authoring/runs.ts` | 3,636 | 4,303 |
| `web/App.tsx` | 3,740 | 4,101 |
| `authoring/landing.ts` | 1,611 | 2,003 |
| `web/session.ts` | 1,156 | 1,012 |

(`core` was given as 6,522 in the first review, counted slightly differently; both columns here use one count.)

- **Changed together:** `authoring` and `web` in 23 of the last 40 merges, against 24 before. The intents have not yet lowered this, though most of these merges are the ones that built them.
- **Modules importing each other in `authoring`:** 1 pair, down from 4.
- **Imports:** `core` and `authoring` import no domain, and no client imports a domain directly.
- **Checks:** all 1,906 tests pass, but two web tests exceeded their 5 s limit in the full run and passed alone in under 2 s: "holds every place of the short list…" in `click-to-add-corners.test.ts` and "moves a set by all its articles at once…" in `floors.test.ts`. The story tests and type check pass; lint gives 3 warnings. This was run in the checkout while the legs work was changing `core`.

## Bugs and faults found

| # | What happens | Cause | Evidence |
| --- | --- | --- | --- |
| A | **Fixed 28 Dec 2026** (petterskerfving/spacemodeller#176). **Clicking a dining set froze the page when there was a kitchen:** 3.3 s with 6 sections, 5.6 s with 12. | `authoring/options.ts:507` collected connectors from every slot, including the plant that stands on the set's table, so the whole set was tried on every worktop. Slots with `on` are now skipped: 28 ms with 12 sections, and the same place. Still open: `aimedAt` in `place.ts` has the same line, so a dragged set can be aimed at a worktop. | reproduced |
| B | **An undo can remove another user's work.** **Fixed 28 Dec 2026.** You place a box and undo at once; yours is refused because another user's box is there; your undo is still sent and removes theirs. | `client/outbox.ts` `rebuild` keeps queued undos when the action before them is dropped. The spec accepts that undo takes the newest action, but does not cover a refused one. | reproduced |
| C | **A saved step can be reported as lost.** **Fixed 28 Dec 2026.** If the server saves a step but its answer is lost, the view drops the step and says "The server cannot be reached". | `client/remote.ts` `send` treats every failed fetch as a refusal. | reproduced |
| D | **Two people starting a room at the same time end up in one room.** The second one's walls are drawn into the first one's room. | Both get the id `room-1`, and `App.tsx` `drawAt` keeps drawing after its own room was refused. | run in a trace, code read |
| E | **Furniture dropped with the pointer on a wall lands outside the room.** Pointing 1.2 m up the back wall put a chair 8.7 m behind it. | `interaction/drag.ts` `askFor` follows the ray through the wall to the level y = 0. | reproduced |
| F | **A new window aimed at a door jumps to the opposite wall.** | This was fixed for dragging an existing one, by holding it to its wall (`onto` in `web/session.ts:604`). Placing does not pass `onto`. **Fixed 28 Dec 2026.** | reproduced |
| G | **Held arrow keys cannot reorder a row.** 12 presses of 10 cm on the end section did nothing; one move of 0.9 m swaps it. | `web/held-key.ts:49` drops the distance of a refused press. A test fixes that rule, so changing it is the owner's decision. | reproduced |
| H | **Moving a set's group of chairs goes through walls.** | `transform` does not check the way for things that say how they move; only `pushSlotType` does. The web uses the latter, so this is met through `sm move`. | reproduced |

Smaller, from reading only:

- Dragging a whole row does not show what moves along, such as a hood, because `App.tsx:1097` asks `isRunPart`, which is false for the row entity (that part reproduced).
- The message that an action was worked out again never shows: `App.tsx:1017` always passes `false`.
- One catalog that cannot be read stops the whole web page (`Promise.all` in `products/index.ts`).
- The event stream (`web/remote.ts`) has no error handling, so it could stop without a message.

## The 16 earlier problems

| # | Problem | Now | Why |
| --- | --- | --- | --- |
| 1 | Placing decided in the web, per kind | **Fixed** | One `place` for every item, gesture and client |
| 2 | Placing and moving disagree | **Fixed** | All three named cases agree. E and F are new differences |
| 3 | Delete, turn and move routed by kind | **Fixed** | `remove` and `transform` in both clients. Whole slot types still have their own |
| 4 | The landing gains a branch per slice | **Worse** | `landed` is 497 lines, was 384; all its ways to carry out a place remain |
| 5 | The same job done several times | **Remains** | "Pin, move, stand" and the connector searches are still four each |
| 6 | Helpers ask what a thing is | **Partly** | `metByRow` is gone; `isGround`, `isGroup` and `heldBy` are called as often as before |
| 7 | Limits in code | **Partly** | `WALL_REACH` is gone; `STAND_IN_REACH` and `RUN_SNAP` remain |
| 8 | Preview is not the action | **Partly** | Accepted previews are; a placement refused from the start still uses an empty session |
| 9 | The web decides what can move | **Remains** | `dragAxis` and `movesOnFloor` in `web/session.ts` |
| 10 | Openings told apart by id | **Fixed** | Both clients use `place`; the category only picks words and a colour |
| 11 | Dead and copied code | **Remains** | `nudge` is used only by tests; `rotateY` is defined 13 times |
| 12 | Shared behaviour tested in the web | **Partly** | The wrappers are thin now, but about 199 of 388 web tests go through them |
| 13 | Hooks for one domain | **Worse** | 8 room-shaped hooks, was 5, all with architecture as their only user |
| 14 | Which kinds mate, worked out in several places | **Worse** | 7 places; the first review said 3, and the trace now counts 5 for that date. `row-group.ts:222` answers differently from the rest for undeclared kinds |
| 15 | Behaviours are closed lists | **Fixed** | Architecture, dining and kitchen bring their own |
| 16 | A single part on a wall cannot be placed | **Fixed, moved** | A mirror can be placed and moved, but `dragAxis` in the web will not drag it |

## New structural problems

1. **The core does not enforce connector kinds for furniture** (P3, reproduced). **Fixed 28 Dec 2026:** `Connect` now checks it for every type. At 760fc3d it accepts a command that hangs a dining chair by its feet on a wall, 1.5 m up. Kinds are only checked by the `connector-compatibility` behaviour, which only the storage types carry. The spec says so on purpose ("Without the behaviour any connectors mate"), but that is at odds with the later principle that the core enforces where a thing may go. The clients never send such a command, so users do not meet it. It matters for surface kinds: "only on a bathroom floor" would be advice, not a rule.
2. **`runs.ts` does too much** (P2, read). 4,303 lines hold at least six jobs, among them two parallel ways to build a row, on a line and on the floor. Held parts and making way (about 860 lines) and keeping runs within their lines (about 415) can be split out almost mechanically.
3. **The landing is steered by refusal codes** (P2, read). `landing.ts` stops or goes on depending on `crosses-obstacle`, "no room for held" and "covers a window", so a domain cannot add a rule of that sort without changing it.
4. **A required floor connector cannot be the first thing in a model** (P4, run in a trace). It is refused until something else has made the world's floor. No catalog has one yet; the next domain may.
5. **Click to add slows with the kitchen** (partly known in the spec). For a base section: 0.2 s with 6 sections, 0.9 s with 12, and 4.2 s with about 20 (the last run in a trace).

## For the legs work under way

Two questions to settle before the legs' behaviour is written (read, not run, and the work has moved on since):

- **Refusing to delete a leg may also block the row's own changes.** `pipeline.ts` calls `deleted` for every `DeleteEntity`, including those a row sends when it rearranges its legs, and does not say who asked.
- **Exchanging one leg exchanges all in its row**, which had no hook at 760fc3d. Uncommitted changes to `exchange.ts` and `intents.ts` suggest this is being solved.

## Proposed order

1. **Fix the bugs**, one small card each: A is done; then B, F, E, H, D and C. G needs a decision first.
2. **Check connector kinds in one place, always, in the core** (new problem 1 with problem 14). Do this before surface kinds and before another domain.
3. **Move `dragAxis` and `movesOnFloor` into `authoring`** (problems 9 and 16), so mirrors and sliding doors can be dragged and an iOS client need not copy them.
4. **Split `runs.ts`, then take the landing apart** (problems 4 and 5, new problems 2 and 3): one way to carry out a place, and "stop here" as data on the refusal.
5. **Surface kinds**, which retire `isGround` and some of the hooks (problems 6 and 13).
6. **Tidy up** (problems 11 and 12): unused code, one `rotateY`, and tests moved to `authoring`. The two slow tests need a longer limit or less work.

## Questions for the owner

- Should the core always check connector kinds, also for types that do not ask for it?
- Should a held arrow key add up through refused presses, so that a row can be reordered by keys?
- When an action is refused, should an undo queued after it be dropped?
- Furniture dropped with the pointer on a wall: against that wall, or refused?
