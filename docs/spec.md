# Space modelling platform — specification v0.1

Oct 4, 2026 · @Petter

## Overview

The platform models physical things at any scale, from a modular storage system to rooms and buildings, in one scale-independent information model. Views are exchangeable projections of that model: a text description, a 2D plan, an interactive 3D scene. People author and change models through a CLI, the web app and later native clients, all of which send the same commands to the same core.

The model accepts partial knowledge as normal. A user can start with one corner of a room or a single shelf, extend it step by step, and connect it to neighbouring rooms or parts later. Behaviours such as snapping or "stay inside the room" attach to entities at runtime and apply no matter which client made the change.

This document captures the design as discussed on 4 October 2026. It is a working specification, not a final one.

## Goals and non-goals

The first versions prove that one generic core can serve several domains, views and clients.

Goals:

- A domain-free core: entities, components, relations, types, connectors, commands, behaviours, projections.
- One command pipeline that every client uses, with the same validation in browser, server and CLI.
- Exchangeable projections, starting with text and 3D.
- Direct manipulation in viewers, such as dragging a part, with live previews.
- Incremental authoring: incomplete models are valid models.
- A design that admits authentication, ownership, sharing and groups later without restructuring.

Non-goals for now:

- Full BIM or IFC compliance; IFC is a source of vocabulary only.
- Real-time multi-user co-editing; server-ordered commands are enough until it is needed.
- Roofs, stairs and other elements that span storeys.
- A general constraint solver; tree placement plus loop checks come first.
- User-scripted behaviours; a built-in registry comes first.

## Requirements

These are the requirements stated so far, numbered for reference.

| ID | Requirement | Roadmap phase |
| --- | --- | --- |
| R1 | An information model separate from its visualisations | 1 |
| R2 | Exchangeable views, including a text representation and a 3D view | 1 (text), 2 (3D) |
| R3 | A CLI for authoring and updating models | 1 |
| R4 | Behaviours that attach dynamically to entities | 1 |
| R5 | Non-physical entities, such as a group of furniture treated as one thing | 1 |
| R6 | The core works at any scale, down to a modular storage system or a LEGO set | 1 |
| R7 | Users manipulate the model through viewers, such as dragging a chair in 3D | 3 |
| R8 | Incremental authoring: start with one room or a corner, extend stepwise, connect to adjacent rooms later | 4 |
| R9 | Native clients can be added | 6 |
| R10 | Authenticated users and ownership of models | 5 |
| R11 | Sharing models between users | 5 |
| R12 | Groups of users with configurable levels of authorisation | 5 |
| R13 | Applications that limit what parts of a model can be seen and changed, such as a room planner treating a storage solution as a solitaire | 4 (scopes), 5 (with users) |
| R14 | Composite objects describe their own changeable properties and operations, so other applications can discover and use them, such as changing door colour from a room planner | 4 |
| R15 | Replaceable visual assets per purpose, such as real-time and high resolution, with a bounding-box fallback when no asset exists | 2 (fallback), later (asset versions) |
| R16 | Parts map to purchasable articles; an article can contain several parts placed as separate entities, and packs can contain multiples | Not yet scheduled |

## Architecture

One core package, shared by browser, server and CLI, holds all model logic; clients, storage and domains sit around it.

&#91;embedded content: architecture · clients, API, core, domains\]

Domain packages build on the core and never the other way round. The server re-runs the same core to validate every command a client sends.

## Core information model

An entity is an id with a set of components; what an entity is follows from its components, not from a class hierarchy. The core knows nothing about rooms, walls or shelves.

### Entities and components

Typical components are `Transform`, `Footprint`, `Mesh`, `Label`, `Physical`, `Connectors` and `Behaviours`. A chair has a transform, a mesh and a physical footprint. A furniture group has a transform and no mesh. A fire zone may have only a label and members. Non-physical entities are entities without geometric components, not a special case.

### Three separate hierarchies

Each entity takes part in three independent structures:

| Hierarchy | Question it answers | Cardinality | Example |
| --- | --- | --- | --- |
| Spatial containment | Which space or storey is it in? | Exactly one container, optional | A chair is in the kitchen |
| Transform parenting | What does it move with? | Exactly one parent, optional | A chair moves with the dining set |
| Logical membership | Which sets does it belong to? | Any number | Fire zone B, items to replace |

They must never be merged into one tree.

### Types and instances

A type is an entity holding shared components and behaviours: a wall type, a shelf model, a LEGO brick. Instances reference a type and may override its values. Changing the type updates every instance. A type can be composite: an assembly saved as a type and placed as an instance, nested to any depth.

### Connectors and mates

A part type declares named connectors. Each has a local frame (position and orientation), a kind such as peg, hole, stud or rail, and compatibility rules. A connection (mate) between two connectors places one part relative to the other and states its freedom: fixed, sliding along an axis, rotating, or snapping to discrete positions. Positions follow from walking the mate graph from an anchored part; loops are checked for consistency within a tolerance.

### Linear connectors

Decided with the owner 13 Dec 2026, "Linear connectors in the core" card. A connector can be a line instead of a point, so a part can hang anywhere along it and slide: a cabinet along a room's wall–floor junction (see "Placing things against the room"), or hooks along a rail.

- **A line is a connector with `line: { direction, length?, ends? }`**, on a catalog connector or one a domain module derives. It starts at the connector frame's position and runs along `direction`, in the part's local axes; the direction may climb but is not zero. Without `length` or `ends` it runs without end both ways; with `length` it spans 0 to `length` metres; with `ends: [from, to]` (added 14 Dec 2026, for a wall's junction between its corners) it spans `from` to `to` metres, either side of its start, so its start need not be at an end. A line has a length or ends, not both, and `to` is above `from`. A place along it past its span is refused as `off-the-line`. A line whose direction is zero or not finite, or whose length is not a finite number above 0, is refused as `invalid-connector`: when its catalog is installed, and, for a derived line, when it is looked up, so nothing is placed from it (fixed 14 Dec 2026 after review).
- **A point connector mated with a line sits `along` metres from its start** and takes the line frame's yaw, so the mated part stays upright and, on a climbing line, rises as it slides (see "Gravity is special"). `along` is stored on the mate on both sides, and `Connect` takes it: it is required when one side is a line (`along-required`), refused when neither is (`not-a-line`), and refused when it is not a finite number (`invalid-along`).
- **Only a point mates with a line**: two lines are refused (`line-to-line`). A line takes any number of mates. A line cannot be a lattice or required (`invalid-connector` when the catalog is installed). A place off a segment is refused (`off-the-line`), within a nanometre of its ends.
- **`Slide { from, to, along }` moves an existing mate along its line**, the connectors given in either order: the part on the point side moves, with everything placed from it, as one command and one undo step. Behaviours judge everything that moves, so no-overlap refuses sliding into another part. A slide that would break a loop of mates is refused like a `Connect` that would (`mate-loop-inconsistent`).
- **In the authoring layer**, `lineMatesOf` finds a part's mates with lines, `nearestAlong` the place along a line nearest a point (within a segment's ends), for a drag, and `slide(session, entity, along)` slides a part mated with exactly one line, as one step labelled "Slide …" (`no-line`, `several-lines` otherwise). Attaching a part to a line by choosing where along it is not built: lines are left out of the open connectors offered for attaching, and parts are mated with lines by `Connect`. The core exports `connectorDefinition(model, ref)`, so the authoring layer sees derived lines too; for a lattice it gives the whole lattice's definition. These choices, the clamping to a segment's ends, `several-lines` and the 1 nm tolerance at a segment's ends were confirmed by the owner 14 Dec 2026, after review.
- **The authoring move takes what hangs on a line along** (fixed 14 Dec 2026 after review). Moving a part whose line others hang on keeps those mates, so the hung parts follow, as they do with the core's `MoveEntity`; before, the move took them off and left them unplaced. Moving a hung part itself still takes it off its line, like any part moved away from what holds it.
- Not built yet: the web view, and the architecture domain's wall–floor junction, the first derived line.

### Units and precision

Geometry is stored in metres as float64. A part system may define a lattice, such as an 8 mm stud pitch or 32 mm hole spacing. Connectors on a lattice store integer grid coordinates so snapping is exact and loops close without drift.

Axes follow glTF and three.js (decided with the owner 11 Dec 2026): y is up, and the front of a part faces +z. A part type's origin is at the bottom centre of its envelope, so it stands on the floor at y = 0 and turns about its own middle. Assets must share this origin and orientation (see "Replacing assets"). The `dining` domain follows it from the start; the demo shelf predates it (see the open question on the front of a part). A type's envelope says where its box lies around the origin (decided with the owner 12 Dec 2026): `envelope: { size, min? }` spans [min, min + size] in the part's axes, and `min` defaults to [0, 0, 0], a box from its corner as the demo shelf's parts have. A part following the convention has min [-w/2, 0, -d/2]. No-overlap and the web view's boxes read it, and a part turns about its origin either way.

### Partial knowledge

Incomplete is a computed status, never a validation error: open boundaries, unknown dimensions, unconnected connectors, unplaced frames. Dimensions can record their source: measured, estimated or assumed.

## Commands and behaviours

Every change to a model is a command, and every command passes through one pipeline. Examples: `CreateEntity`, `SetComponent`, `MoveEntity`, `Connect`, `Disconnect`, `AddToGroup`.

The pipeline runs in this order:

1. Authorise the command for the principal (a pass-through until authentication exists).
2. Let behaviours on affected entities adjust it, for example snapping a position.
3. Validate it against the schema and against behaviours; collect violations.
4. Apply it, producing a new model state.
5. Let behaviours react with follow-on commands, for example moving group members or recomputing a room's area.
6. Append it to the command log.

The log provides history, undo, audit, assembly instructions and, later, synchronisation between viewers.

### Behaviours

A behaviour attached to an entity is data, such as `{ type: "keep-inside-container", margin: 0.1 }`. Its implementation lives in a registry in the core. Behaviours can therefore be attached, detached and configured at runtime from any client without code changes. Behaviours attached to a type apply to all its instances.

```ts
interface Behaviour<P> {
  type: string;
  adjust?(cmd: Command, e: Entity, m: Model, p: P): Command;
  validate?(cmd: Command, e: Entity, m: Model, p: P): Violation[];
  react?(cmd: Command, e: Entity, m: Model, p: P): Command[];
}
```

Implementations must be pure and deterministic, so the browser's preview and the server's verdict always agree. Initial candidates: snap to floor, snap to grid, keep inside container, keep corners orthogonal, no overlap, keep openings inside their wall, connector compatibility.

## Core API, phase 1

The first slice of the core's public surface, as assumed by the shelving story test in `packages/storage/test`. Declarations live in `packages/core/src/api.ts`.

```ts
createEditor({ actor }): Editor
editor.install(catalog)          // dispatches InstallCatalog; returns the same result as dispatch
editor.dispatch(cmd)             // { ok: true, changes } | { ok: false, violations }; one action labelled with the command's type
editor.dispatchAction({ label, commands, actor? })   // one action, all or nothing
editor.undo({ actor? }), editor.redo({ actor? })     // the last action on the model, or the last one undone
editor.history                   // { undo?, redo? }: labels of what undo and redo would act on
editor.follow(entries)           // appends entries another editor logged, applying their changes
editor.model                     // immutable; a rejected command leaves it identical
editor.log                       // accepted commands only: { seq, actor, action, label, command, changes, at?, application? }
editor.fork()                    // a new editor from this model and log; each goes its own way

{ type: "CreateEntity", id, label?, instanceOf?, transform?, container?, parent? }
{ type: "AddToGroup", group, member }
{ type: "RemoveFromGroup", group, member }          // membership only; parent and transform stay
{ type: "SetContainer", entity, container? }        // omitted: out of its container
{ type: "SetParent", entity, parent?, transform? }  // omitted parent: independent
{ type: "Connect", from: ConnectorRef, to: ConnectorRef, along? }   // along: metres on a line
{ type: "Disconnect", from: ConnectorRef, to: ConnectorRef }   // either order
{ type: "Slide", from: ConnectorRef, to: ConnectorRef, along }   // either order; moves a mate along its line
{ type: "MoveEntity", entity, transform }   // relative to its parent, if any
{ type: "InstallCatalog", catalog }
{ type: "AttachBehaviour", entity, behaviour }   // replaces one of the same type: that configures it
{ type: "DetachBehaviour", entity, behaviour }
{ type: "DeleteEntity", entity }

worldTransform(model, id)        // { position, yaw }
containerOf(model, id), contents(model, id)   // spatial containment, one level
parentOf(model, id), children(model, id)      // transform parenting, one level
billOfMaterials(model, { root? }) // { type, count }[], sorted by type id, groups excluded
incomplete(model, { root? })     // Gap[]: unplaced parts, unmated required connectors
renderText(model, { root })      // string
```

Decisions:

- **Package scope** is `@space-model/*`. Packages export TypeScript source directly; there is no build step yet.
- **Node** is 22 LTS (`.nvmrc`, `engines`).
- **`Connect` direction.** `from` is the part being placed and `to` is the side already in place. The first `Connect` for an unplaced part places it; later ones on a placed part close a loop and are checked within a tolerance (`mate-loop-inconsistent`).
- **`ConnectorRef`** is `{ entity, connector, at? }`, where `at` holds integer lattice coordinates `[column, row]`.
- **A mate makes two connector frames coincide**, in position and yaw. Which way a connector "faces" is encoded in the catalog's frames, so a mirrored part (such as the right side panel, turned 180°) uses mirrored frames on the parts that mate with it. A connector frame is `{ position, yaw }` in the part's local axes; yaw is about the vertical (y) axis, and positive yaw turns +x towards -z.
- **Lattice connectors.** A connector with a `grid { pitch, columns, rows }` is addressed by `at: [column, row]` with `0 <= column < columns` and `0 <= row < rows`. The connector at `[column, row]` sits at `frame.position + (0, row × pitch, column × pitch)` in the connector's own frame axes, so the offset turns with `frame.yaw`. Rows go up, columns go back.
- **Placement is derived, not stored.** An entity with an explicit `transform` and no transform parent is anchored. Everything else is placed by walking the mates from the anchored entities; `worldTransform` throws for an entity that is not placed. A mate between unplaced parts is valid (partial knowledge). Mates are stored on both entities. The solver is symmetric: `from` and `to` only say which part the author is placing.
- **Loop tolerance.** A mate that reaches an already placed part must agree with it within 0.1 mm (1e-4 m) and 1e-6 rad, or the `Connect` is rejected with `mate-loop-inconsistent`.
- **Anchored parts are independent roots.** Each can be placed anywhere. A mate that links parts placed from different anchored parts, such as a shelf between two side panels, then checks that they are the right distance apart. The `mate-loop-inconsistent` message names the connectors, how far off they are, and the anchored parts each side is placed from, so a user hears which placements to check. Moving a part after mates exist is not covered yet (see open questions).
- **Groups and parts are disjoint.** A group is an entity without a type; a part is an entity with one. `AddToGroup` rejects a part as the group with `not-a-group`; a part can be a member of any number of groups. Its other violations are `unknown-entity`, `member-is-group` (an entity added to itself) and `already-member`.
- **`RemoveFromGroup` takes a member out of a group** (12 Dec 2026, for chairs leaving a dining set). It changes the group's members only: the member's parent, transform and its other groups stay as they are, so a client that also wants the part to stand on its own sends `SetParent` without a parent, which keeps its world position. The other members keep their order. Its violations are `unknown-entity` (group or member), `not-a-group` and `not-a-member`. The behaviours of the group and the member run, as for `AddToGroup`.
- **Connect violations:** `unknown-entity`, `unknown-connector`, `invalid-lattice-coordinate`, `self-mate`, `already-connected`, `mate-loop-inconsistent`. Connector compatibility and one-mate-per-connector are behaviours and come with the behaviour registry, not with `Connect` itself.
- **Envelope.** A part type may have `envelope: { size: [x, y, z] }`, an axis-aligned box spanning `[0, size]` from the part's local origin, turned by the part's yaw. A part whose origin should sit at its centre in some direction is therefore modelled with its origin at a corner and frames offset to match.
- **Behaviours are data attached to a type or an entity.** A `BehaviourSpec` is `{ type, ...params }`. A type's behaviours apply to every instance, before the entity's own. `Behaviour<P>` has `parse` (reads the params or says what is wrong), and the optional `adjust`, `validate` and `react` hooks. Specs are checked against the registry when a catalog is installed or a behaviour attached (`unknown-behaviour`, `invalid-behaviour`). The registry is a list given to `createEditor({ actor, behaviours })`, defaulting to `builtInBehaviours`; extending it means passing `[...builtInBehaviours, mine]`.
- **The behaviours of the entities a command is about run.** Those are the created entity (through its type), both groups and members of `AddToGroup`, both parts of a `Connect`, and the target of `AttachBehaviour`, `DetachBehaviour` and `DeleteEntity`, the entity and container of `SetContainer`, the entity and new parent of `SetParent`, both parts of a `Disconnect`, for `Slide` both parts and every entity whose placement the slide changes, and for `MoveEntity` the entity and every entity whose placement the move changes, those held by its mates included. Everything that moves with the parts of a `Connect` or the entity of a `SetParent` (their children, theirs, and so on) is affected too, so no-overlap judges a chair carried by a set that has no behaviours itself. Violations from several of them are de-duplicated.
- **Pipeline order, as built.** Behaviours adjust the command, which is then checked by the core (schema, entities, connectors). Only a command that passes is shown to behaviours' `validate`, so they never see an invalid one. Then it applies, then behaviours `react`. Follow-on commands run through the same pipeline on the new state; if any is rejected, or reactions nest more than 16 deep (`reaction-depth-exceeded`), the whole command is rejected. The log holds one entry for the original command, with the changes of the follow-ons appended. `previewCommand(model, command)` gives behaviours the model a command would produce, for judging by result.
- **`snap-to-grid`** `{ pitch, axes? }` rounds the position of a created entity to the nearest grid line on the given axes (default `x` and `z`; a tie rounds up). It is applied through the type, since the entity does not exist yet.
- **`connector-compatibility`** rejects a `Connect` (`connector-incompatible`) unless either connector's kind lists the other in `matesWith`. Without the behaviour any connectors mate.
- **`no-overlap`** `{ margin? }` rejects (`parts-overlap`) a command that places or moves a part so that its envelope overlaps that of any other placed part. A command can move several parts at once, by placing a whole assembly through one mate; all of them are checked. Parts touching, or penetrating by less than 1 µm, do not overlap. `margin` (metres, default 0) is the clearance required. Envelopes are compared as oriented boxes in the horizontal plane plus a vertical interval. The check runs when any entity the command is about carries the behaviour, and it also treats parts without the behaviour as obstacles; it applies to every part the command moves, not only to those that carry it.
- **Parts and scope.** A part is an entity with a type; groups and other entities without one are not parts. `billOfMaterials` and `incomplete` cover the whole model, or with `root` the group and everything in it, nested groups included, each entity once (groups that contain each other are fine). An unknown `root` throws.
- **Incomplete is a status.** `incomplete` returns gaps of two kinds: a part that is `unplaced` (no path of mates to an anchored part), and a connector marked `required: true` in its type that has no mate (`unconnected`). `required` is not allowed on a lattice connector; `InstallCatalog` rejects it with `invalid-connector`.
- **Required when available** (decided with the owner 14 Dec 2026): a connector may say `required: "when-available"`. It counts as required only while some other entity in the model offers a connector it could mate with (of its type or derived by a domain module, of a compatible kind); with nothing to mate with, it is optional. A kitchen section's back is required once the model has a wall–floor junction and optional before; a sink's water connector will be the same once there are water points (see the card "Water points in the architecture domain"). The back of a part in a run (see "Runs along a line") counts as met for every part of the run while one of them is mated by its back, since the others hang on it by their sides.
- **Text projection format.** An indented tree, then what is missing:
  ```
  Bookcase (unit)
    Contains: 2 × side-panel@1, 3 × shelf@1, 12 × shelf-pin@1
    shelf-1: 0.194 m above the floor (shelf@1)
    ...
  Incomplete: nothing
  ```
  A group (an entity without a type) shows `label (id)` or its id, and a `Contains:` line with its parts by type. A part shows `name: height (type)`, where name is `label (id)` for a part with a label (since 11 Dec 2026, so ids such as ULIDs can be read off the text) or its id, and height is the world y of its origin in metres above the floor (y = 0), or `not placed`. An entity already listed is shown again as `name (listed above)`. When something is missing, `Incomplete:` is followed by one `- name: reason` line per gap. An unknown root throws.
- **Cost.** The solver re-walks the whole mate graph on every `Connect` and every `worldTransform` call. That is fine at phase 1 sizes; caching comes if profiling asks for it.
- **Rotation** is yaw only for now. Full 3D rotation (quaternion) waits until a domain needs it.
- **Text projection.** Phase 1 tests assert on substrings, not an exact format: label, part counts per type, shelf heights, and an `Incomplete:` line.
- **Catalogs are installed by a command.** `InstallCatalog` copies the catalog's types and connector kinds into the model and is logged like any other command, so the model is self-contained and replayable (rule: commands are the only way to change a model). Installing a type id that already exists is a violation; restating an identical connector kind is allowed, a different one is a conflict. The cost is that the catalog sits in the log; referencing it by content hash is a later optimisation.
- **Log entries** carry `seq`, `actor`, the original command and the resolved `changes`. Replay applies `changes` only. An entry the server stored also carries `at` and `application` (see "Model server"); the core never sets them, since it has no clock, and keeps them on entries it follows.
- **The log is divided into actions** (built 11 Dec 2026, "Two browsers edit one model" card). Every entry carries `action`, a number shared by the entries of one action and one higher than the action before, and the action's `label`, given by the client (such as "Attach Shelf 2 with 4 supporting parts"). `dispatchAction` runs the commands of one action in order, each through the whole pipeline and seeing the ones before it, and keeps all or none of them; a rejected action logs nothing. `dispatch` is an action of one command, labelled with its type.
- **Undo and redo are actions in the log** (decided with the owner 11 Dec 2026, built the same day). `{ type: "Undo" }` and `{ type: "Redo" }` are a separate `HistoryCommand`, not part of `Command`, so the pipeline and behaviours never see them. Undo takes back the last action on the model that is not already undone, whoever made it; redo puts back the last one undone, and is no longer offered after any new action. Both append entries whose `changes` set every entity the action touched back to how it was before (or, for redo, after) it: an entity created is `removed`, one deleted or changed is `set` to its earlier components with `unset` for those it gained, so the log stays append-only and replay still applies changes only. They are labelled `Undo <label>` and `Redo <label>` and logged as the actor who asked. Violations: `nothing-to-undo`, `nothing-to-redo`, and `not-undoable` for an action that installed types, since a model cannot lose types its other parts may use (the scene a model starts with is such an action). An undo does not check what later actions built on the action it takes back: undo goes back one action at a time, latest first, so nothing later is left standing on it.
- **Following another editor's log.** `follow(entries)` appends entries logged elsewhere, such as by the server, by applying their stored changes, so a client's editor is a copy of the server's log. Entries must continue its log exactly (`log-mismatch` otherwise: a gap, a sequence number out of order, or an action number that skips).
- **Model state** is copied on every accepted command. That is fine at phase 1 sizes; structural sharing comes if profiling asks for it.
- **Violations** are `{ code, message, entity? }`; a rejected command is not logged.
- **`DeleteEntity` keeps what rested on the deleted entity** (decided 10 Dec 2026). It removes the entity, the mates other entities have with it, its membership of every group, and the containment and parent links others have to it (see "Changing or removing a parent keeps the world position"); its only violation is `unknown-entity`. Nothing else is deleted or moved. A part that rested on it stays where its other mates hold it and reports the connector left open, or becomes unplaced if nothing holds it any more; both show in the incomplete status, in keeping with incomplete being a status, not an error. Because the solver walks mates both ways, a part can stay placed through a part that rested on it: delete a side panel and its pins stay, held by the shelf on them, each missing its hole. Deleting an anchored part, a group (its members stay) or a part in any number of groups is allowed. The resolved changes end with a new change kind, `{ kind: "removed", entity }`, so replay from changes covers deletion. Rejecting the delete while something depends on it, and deleting the dependents too, were considered and not chosen.

- **Spatial containment and transform parenting** (decided and built 10 Dec 2026). Both are trees, stored on the child as one id each: `container` (which space or storey it is in) and `parent` (what it moves with). They are independent of each other and of groups: being in the kitchen does not place a chair relative to the kitchen, and a chair can be in the kitchen, move with the dining set and belong to any number of groups at once. Any entity can be a container or a parent, parts included, since the core knows no spaces or storeys. `CreateEntity` takes optional `container` and `parent`; `SetContainer { entity, container? }` and `SetParent { entity, parent?, transform? }` change them, and leaving the target out removes the link. Violations: `unknown-entity`, `container-cycle` and `parent-cycle` (an entity in or under itself, directly or not, including on `CreateEntity`), `transform-required`, `parent-not-placed`, `no-parent` (leaving a parent it does not have), and `mate-loop-inconsistent`. Queries go one level: `containerOf`, `contents`, `parentOf`, `children`.
- **A transform parent places its children.** A child's `transform` is relative to its parent, and a parent link needs one. Once the parent is placed, by its own transform or by mates, the child is placed from it, and its own mates place others from there. A parent is never placed from its child. For a set of furniture, the parent is the set itself, an entity without a type that also groups the pieces, not one of the pieces: each piece is positioned relative to the set, so moving the set moves them all, and moving the table within the set leaves the chairs where they are. Group membership and parenting stay separate links, set with `AddToGroup` and `SetParent`, even when the same entity holds both. A child also reached by mates is a loop closure, checked within the same tolerance as mates, so a `SetParent` whose transform disagrees with the child's mates is rejected with `mate-loop-inconsistent`.
- **Changing or removing a parent keeps the world position.** `SetParent` without `transform` rewrites the stored transform so the entity stays where it is: relative to the new parent, or as a world transform when it leaves its parent. That needs both to be placed (`parent-not-placed`; an entity that is not placed needs an explicit transform, `transform-required`). With `transform`, it is taken as given, relative to the new parent or the world. `SetParent` changes the parent only: an entity without a parent that is given no parent is refused with `no-parent`, even with a transform, since moving is `MoveEntity`'s job (decided 11 Dec 2026; until then `SetParent` doubled as a move). `DeleteEntity` takes the deleted entity's contents out of the container and turns its children into independent entities at their world position. A child whose parent was not placed loses its transform, which was relative to the deleted entity, and stays unplaced unless its mates place it; numbers relative to something gone would place it somewhere it never was (confirmed by the owner 11 Dec 2026; keeping the numbers as a world position and rejecting the delete were considered and not chosen).
- **`Disconnect` removes one mate** (decided and built 11 Dec 2026). `from` and `to` name the two connectors in either order, with `at` for a lattice position; the mate is removed from both parts. Violations: `unknown-entity`, `unknown-connector`, `invalid-lattice-coordinate`, and `not-connected`. Nothing moves or is anchored: a part that loses its only route to an anchored part becomes unplaced and shows in the incomplete status, as after `DeleteEntity`. Inside an assembly this cannot happen, since parts are placed by their parents (see "Assemblies").
- **`MoveEntity` sets an entity's transform** (decided and built 11 Dec 2026): relative to its parent if it has one, otherwise in the world. Everything placed from it follows, by mates or as children, since placement is derived. It is strict: if the new placement disagrees with any mate or parent link, such as a side panel pulled away from shelves that also rest on the other panel, it is rejected with `mate-loop-inconsistent`. A part with no transform and no parent that its mates place is refused with `placed-by-mates`, even to where it already is, because a position of its own would anchor it in the world and it would stop following what holds it; such a part moves through its assembly (as a child of its unit, see "Assemblies") or after `Disconnect`. A part that was not placed at all becomes anchored where it is put (confirmed by the owner 11 Dec 2026). Its other violation is `unknown-entity`. If a behaviour adjusts a move, the parts the adjusted move carries are the ones judged. Taking a part out of what holds it is `Disconnect` first, or the authoring move action (see "Assemblies").
- **`ClearTransform { entity }` takes away an entity's own transform** (decided with the owner 14 Dec 2026): it is then placed by its mates, or unplaced if it has none, as when a part standing on its own joins a row and hangs on its neighbour. Violations: `unknown-entity`, `no-transform` (it has none) and `mate-loop-inconsistent` (its mates place it inconsistently).
- **Removing a component is a change of its own**, `{ kind: "unset", entity, components }`, because `set` merges and a missing value does not survive JSON, so replay from saved changes would otherwise keep a link that was removed.
- **Catalog** is plain JSON-serialisable data, never code: connector kinds with their compatibility rules, and part types with versioned ids, dimensions and envelope, connectors (local frame, kind, optional lattice) and behaviours as `{ type, ...params }` entries. Behaviour implementations stay in the core registry. Connector fields are settled below; behaviour fields come with the behaviour registry.

## Persistence

Each design is stored as an append-only log of accepted commands, with periodic snapshots for fast loading. The current state is the result of applying the log in order.

### Log and snapshots

Every accepted command is appended with a sequence number, actor, application and timestamp. A snapshot is written every N commands and on explicit save; loading reads the latest snapshot and applies the commands after it. The same log provides history, undo, audit, assembly instructions and synchronisation between viewers.

### Log the effect, not only the intent

Each entry stores the resolved changes produced after behaviours have adjusted and reacted, as concrete component updates, alongside the original command. Replay applies these stored changes and never re-runs behaviour code. Saved designs therefore do not shift when behaviours are improved later.

### Versioned types, catalogs and schema

Instances reference a type at a version, such as `shelf-unit@3`. A catalog update leaves existing designs unchanged; an application may offer an upgrade that the user accepts as a normal command. Snapshots carry a schema version, and migrations upgrade old snapshots and log entries on load.

### Models referencing models

A storage solution is its own model with its own log, owner and sharing, edited in the storage planner. A room model holds a placed instance that references it, as linked files do in CAD. The reference is either pinned to a version or follows the latest. This makes the solitaire boundary between applications a document boundary as well.

### Versions and alternatives

A named version, such as "sent to customer", is a tag on a log position. Design alternatives are branches from a log position; they are not needed early, but the log allows them without a new storage model.

### Storage layout

| Table | Holds |
| --- | --- |
| models | Id, owner, kind, current sequence |
| commands | Model id, sequence, actor, application, intent and resolved changes as JSONB, timestamp |
| snapshots | Model id, sequence, schema version, state as JSONB |
| tags | Model id, sequence, name |
| model\_references | Referencing model, referenced model, pinned version or latest |

Writes carry the expected sequence number, so concurrent edits fail visibly instead of overwriting each other. Meshes and catalog assets live in object storage, referenced by content hash. A declarative model file, when one comes, is an editable view that compiles to commands, not where a design is stored.

## Projections and interaction

A projection is a function from a read-only model to an output: `project(model, options) → output`. Adding a view never changes the core.

| Projection | Output | Runs in |
| --- | --- | --- |
| Text | Indented tree or prose, including what is still missing | Core: CLI, server, browser |
| 3D scene | Scene graph rendered with three.js; glTF export for native clients | Browser, server for export |
| 2D plan | SVG with outlines, hatching and door swings | Browser or server |
| Bill of materials | Parts counted by type | Core |
| Assembly instructions | Ordered `Connect` steps from the command log, each rendered in 3D | Browser |
| Exploded view | Parts pushed apart along connector axes | Browser |

Every interactive projection keeps a two-way mapping between entities and view objects, so a picked mesh resolves to an entity id. Incomplete parts are shown as such: open boundaries dashed or faded, open ends and free connectors offered as handles.

### Viewers send intents, not edits

A viewer never mutates the model directly. A drag works like this:

1. On pointer down, the viewer resolves the picked object to an entity.
2. While dragging, it asks the core for a preview of a hypothetical command; behaviours adjust and validate it, and the viewer draws the result, marking violations. Nothing is committed.
3. On drop, one command enters the pipeline, is applied optimistically, and is sent to the server, which revalidates it with the same core and confirms or rolls back.

The first shared web view (11 Dec 2026) was not yet optimistic: the drop's action was sent and the view changed when the server accepted it. Since 13 Dec 2026 it is (see "Pending actions are shown at once"). Previews while dragging stay local.

The CLI and native clients produce the same commands, so behaviours apply wherever an edit comes from.

### Authoring layer

Decided 10 Dec 2026. Between the core and the clients sits `@space-model/authoring`: actions a user means, such as "attach a shelf here" or "delete this shelf", turned into the core commands that carry them out. It exists so that clients do not each repeat how a gesture becomes commands; the web view is its first user, and the CLI's actions in phase 2 are meant to use it too.

- **Same rules as the core.** It depends on the core only, never on a domain package. It is pure and deterministic, and it names no domain: what it does follows from the catalog (connectors, kinds, `required`). It changes a model only by sending commands through the core's pipeline, and the core decides whether each is accepted. The rule covers its tests too: they build small catalogs of their own, as the core's tests do, rather than use a domain package's catalog.
- **A session knows its client.** `startSession` takes the actor (such as `web` or `cli`), and every command the session sends, undo and redo too, is logged as that actor.
- **It holds** the editing session (the catalog, the commands that set the scene, and the actions taken so far, each with the commands it became), attach with its choice of connector and its snapping, supporting parts, delete, ids for new entities, and the connector queries an action needs (open connectors, which kinds mate, where a connector is in the world). Every action starts from a fork of the session's editor (see the open question on asking whether a command would be accepted). Undo and redo are the core's (since 11 Dec 2026); the session's `undo` and `redo` call them on a fork.
- **The scene is one action.** `sceneAction(catalog, seed)` is the catalog's installation and the seed's commands as one action labelled "Set the scene". `startSession` dispatches it when it is given no editor; given an editor, such as one following a server's log that already holds the scene, it uses that. The scene cannot be undone, as it installs types.
- **Each action is recorded as one action in the log.** An action is worked out one command at a time on a fork, as before; the session then sends its commands again as one `dispatchAction` with the step's label, so the log has one action per gesture. That is one extra pass through the pipeline, which is cheap. The step's commands are exactly what a client sends to a server.
- **Ids come from the client** (11 Dec 2026). A session can be given `newId: (type) => id`; the web view gives ULIDs when it works on a shared model, and tests give one that counts. Each new entity then also gets a label, the type's label and the lowest number not used by an entity of that type, such as "Shelf 2", and steps are labelled with labels ("Move Shelf 2"). Without `newId`, ids stay readable as before (`shelf-2`), for the CLI and the local web demo.
- **Clients keep** presentation: drawing, picking, hover previews and hints about where a part fits, with any shortcuts taken to keep them fast.
- **An action can become several commands**, and it is accepted or rejected as a whole, in the session and on the server alike.
- Domain packages may later add actions of their own on top of this layer, as the architecture domain's friendly commands would.

#### Assemblies

Decided 11 Dec 2026 with the owner, and built the same day.

- **An assembly is a group that is an ancestor of all its members** in the parent tree (reworded with the owner, 11 Dec 2026). A unit (such as a bookcase or a PAX frame) is an entity without a type whose parts are its members and sit under it in the parent tree, positioned relative to it: most are its children, and a shelf's pins are children of the shelf, so still descendants of the unit. Every member therefore moves with its group. A descendant need not be a member: a frame's panel sits under the wardrobe but is a member only of its frame. Assemblies nest: two frames can be members and children of a wardrobe, which moves them together. Membership and parenting stay two links in the core, since the hierarchies are never merged and some groups are only lists (fire zone B, items to replace) that move nothing. "Assembly" is not recorded in the model: the authoring actions ("add to assembly", attach, move) keep the rule, and the core does not check it.
- **Supporting parts are children of the part they support.** The pins of a shelf have the shelf as their parent, so they move with it, and they are still mated to the holes they sit in. This revises "Supporting parts come with the part": a shelf moved within its unit takes its pins along and they are re-mated at the new place, both at once.
- **Placement comes from the parent tree; mates are checked.** In an assembly every part is placed through its parents from the anchored top, and a mate between parts that are both placed is a loop closure, checked within 0.1 mm. That check is what keeps a shelf on a hole row rather than between two.
- **What moves.** Moving an entity moves it and everything under it in the parent tree, by setting its transform relative to its parent. Moving the wardrobe moves every frame, shelf and pin; moving a shelf moves the shelf and its pins within its unit; moving one frame takes it out of line with the other, which happens only when that frame is moved on purpose.
- **The core move is strict; the authoring move does what the user means.** `MoveEntity` is rejected when a mate to something outside the moved subtree would break (`mate-loop-inconsistent`). The authoring "move" action disconnects those mates, moves the entity, and connects its supporting parts to the connectors they land on at the new place, all or nothing and one undo step; if a pin finds no hole there, nothing changes.

As built (11 Dec 2026; the owner confirmed the choices below that the decision above left open: pins as members of the unit with the shelf as parent, only supporting parts made with a part becoming its children, only required connectors re-plugged, and flat models taking a mate-held part off its mates):

- **`addToAssembly(group, member)`** sends `AddToGroup` and `SetParent`, so the member keeps where it is. A part that already has a parent is refused with `already-in-assembly` (decided with the owner): moving parts between assemblies waits for an action that takes a part out of one first; the core has the command for it, `RemoveFromGroup`, since 12 Dec 2026.
- **Attaching in an assembly.** An attached part joins the assembly of the part it is attached to: the nearest group among that part and its ancestors in the parent tree (`assemblyAt`), so a shelf attached to a panel of the second bookcase joins that bookcase (decided with the owner 14 Dec 2026, with the bookcase template). A part attached to something in no assembly joins the session's group only if that something is one of its members, such as a panel of the flat phase 1 unit; otherwise it stays free (decided with the owner 14 Dec 2026, after review). So a pin put in a side panel standing on its own does not join Bookcase 1, which it would then hold in place. When that group is placed, an attached part becomes its child, and the supporting parts made with it become children of the part. Parts that were already there keep their parent, so a beam laid across two posts of a frame does not take the posts over, and pins attached on their own stay children of the unit. Supporting parts stay members of the unit's group, so its bill of materials still counts them; their parent is the part they support, which keeps the unit their ancestor.
- **The move action** (`move` on a session, `moveOn` on an editor) takes the entity and everything under it in the parent tree. Every mate between that and the rest is disconnected; then `MoveEntity`; then each of those connectors on the moving side that is `required` (a pin's peg, a shelf's seat) is connected to the nearest open compatible connector within 1 mm of where it landed, and if one finds none the action fails with `support-not-held`. Other mates stay apart: moving one side panel of a plain unit on purpose leaves the pins of the shelves open, and moving one frame of a wardrobe splits it. A part its template holds, such as a side panel of a bookcase placed from `bookcase@2`, is refused with `held-by-template` (see "A bookcase template"). A part held only by mates, as in models built before assemblies, is taken off them and must land where its required connectors find others.
- **`sm move`** uses the move action, worked out on a scratch copy of the model and then committed. The CLI example (`packages/cli/examples/shelving-unit.commands.json`) and the web view's starting scene build the bookcase as an assembly: the unit is anchored at the origin, the panels are its children, each shelf is the unit's child and its pins are the shelf's. The phase 1 story test keeps building the flat unit, as the core's exit criterion.

## Assets and representations

Visual assets are presentation, not model: a type defines what an object is, and assets only define how it looks in a given viewer. Replacing an asset never changes a design.

### What the type owns, what assets own

The type owns everything that affects the design: dimensions, envelope, origin and orientation, connectors, and material slots that parameters bind to. It is versioned and pinned in saved designs. Assets are swappable files attached to a type for a purpose; they are not recorded in the model's log.

### Representations by purpose

| Representation | Used by | Typical format |
| --- | --- | --- |
| Bounding box | Any 3D viewer; always available, generated from the envelope | None |
| Proxy | Fast previews, large scenes, mobile | Low-poly glTF |
| Real-time | Interactive 3D viewer, levels of detail | glTF with compressed textures |
| High resolution | Photorealistic rendering | USD or high-poly glTF |
| Plan symbol | 2D plan projection | SVG |
| Thumbnail | Catalogs, property inspectors | Image |

### Resolution and fallback

A projection asks an asset resolver for the best asset for a type version, a purpose and the viewer's capabilities. The resolver walks a fallback chain, for example high resolution, then real-time, then proxy, then bounding box. A 3D viewer shows the bounding box immediately and swaps in the asset once it has loaded.

### Replacing assets

Each asset has versions and a status such as draft or approved. By default viewers resolve the latest approved version, unlike types, which are pinned. A new armchair asset therefore appears in every existing design without any change to those designs. A viewer may opt in to drafts for review.

When an asset is registered, it is checked against its type: it must fit the envelope within a tolerance and share the type's origin and orientation, so connectors and placement still line up.

### Materials follow parameters

Assets expose named material slots, such as door front or frame. A parameter like door colour binds to a slot, so changing colour needs no new asset, and every representation of the same type responds to the same parameter.

Asset files live in object storage, addressed by content hash, which also makes caching in viewers straightforward.

## Templates: recurring arrangements in catalog data

Decided with the owner 13 Dec 2026, on the "Templates with slots for recurring arrangements" card. A template describes an arrangement that recurs: a dining set (a table and chairs), a lounge (a sofa, a coffee table, a rug and a floor lamp), a work desk with its parts. It is a generic concept, defined in catalog data alone: a new template needs no code, and no code names a template, a slot or a kind of product. The dining set was the first arrangement, built as dining code; it is now the first template.

- **Templates are part of the core's catalog** (decided with the owner 13 Dec 2026). A catalog has an optional `templates` list beside its types, installed with `InstallCatalog` and versioned like types (`dining-set@1`), so a model knows the templates it was built from and an installed template never changes. This revises the decision of 12 Dec 2026 that the dining set and its chair spots stay out of the core's catalog format.
- **A template is a list of slots.** Each slot has an id, the categories of article that may fill it, the article that fills it when the template is placed (`fill`, optional: without it the slot starts empty), and where it stands relative to the template's origin (`transform`, position and yaw). A template may name one slot its `anchor` and give a `joinDistance` in metres; both are needed for articles to leave and join by distance (see below). A template may also say `membersMoveAlone: false` (true when left out, decided with the owner 14 Dec 2026): its articles then do not move or turn on their own, and the group moves only as a whole. The core checks that it is true or false.
- **Categories are flat tags on a type** (decided with the owner 13 Dec 2026): an optional `categories` list on a catalog type, such as `["chair", "dining-chair"]`. An article fits a slot when it has any of the slot's categories. A hierarchy can come later.
- **The model records slots on the group** (decided with the owner 13 Dec 2026: generic core fields rather than components that domains add). A placed template is a group with `template` (the template's versioned id), set by `CreateEntity`, and `slots`, a map from slot id to the member that fills it. A slot missing from the map is empty, which is a normal state, not an error. `AddToGroup` takes an optional `slot`; the core refuses it unless the group has a template with that slot (`unknown-slot`), the slot is empty (`slot-filled`) and the member's type has one of the slot's categories (`slot-category`). `RemoveFromGroup` and `DeleteEntity` empty the slot of the member they take out. Because the rule is in the core, every client and the server see it the same way. The general question of how domains add components stays open.
- **On install** the core checks a template: a versioned id not already installed (`template-exists`), slot ids unique, the anchor naming a slot, and each `fill` naming an installed type (or one in the same catalog) with a category its slot allows (`invalid-template`). Like types, templates cannot be uninstalled, so an action that installs them cannot be undone.
- **The generic actions are in the authoring layer** (decided with the owner 13 Dec 2026), since they name no domain: placing a template, moving a member in and out of it, and which entity a drag moves. Domain packages such as `dining` and `living` keep only data and assets.
  - `placeTemplate(session, template, transform)` adds the group at the transform, labelled with the template's label and the lowest free number ("Dining set 1"), and for each slot with a `fill` an article at the slot's transform, a child and member of the group filling that slot, as one step. The core refuses it if anything overlaps.
  - `moveMember(session, entity, transform)` takes the world transform an article is dropped at. An article in a template group stays in it while within the join distance of its anchor's footprint, even if another group's anchor is nearer; once the anchor slot is empty (its article deleted), nothing holds it, so it leaves wherever it is dropped. Beyond it, it leaves: it is taken out of the group, its slot empties, and it stands free where it was dropped. A free article dropped within the join distance of a template group's anchor joins it (the nearest such anchor, the lower id on a tie) if some slot of that template accepts its categories: it takes the empty slot nearest the drop whose categories it fits, or, with none empty, joins at the top level of the group, holding no slot (decided with the owner 13 Dec 2026, the owner's working hypothesis from the card). An article no slot of the template accepts never joins. The distance is from the article's origin to the nearest point of the anchor's footprint on the floor, as for chairs before.
  - `dragTarget(model, entity)` is the group for the article filling the anchor slot, so dragging a dining table moves its set; anything else moves itself.
  - `placeArticle(session, type, transform)` places a single article on the floor as one step (added with the owner 13 Dec 2026, so other chairs and tables can be used before replacing exists). Dropped where `moveMember` would let it join a group, it joins that group the same way; otherwise it stands free.
- **Anchor slots take no extra members** (decided with the owner 13 Dec 2026, after review). An article joins a group at the top level only if a slot other than the anchor fits it, so a second table dropped near a dining set stays free. A group whose anchor slot is empty (its table deleted) has nothing to measure from, so no article joins it by distance; refilling it is left for later.
- **Replacing articles** (decided with the owner 13 Dec 2026, second slice). Slots holding the same kind of article share a **slot type**, named by an optional `slotType` on the slot in the template data (the six chairs of a dining set share `chair`); a slot without one is a slot type of its own.
  - **The group records it** (decided with the owner): `slotArticles`, the current article of each slot type that has been replaced (otherwise the `fill` of the type's first slot that has one), and `detached`, the slots whose follows flag is off. Two generic core commands set them: `SetSlotTypeArticle { group, slotType, article }`, refused unless the group's template has that slot type (`unknown-slot-type`) and the article is installed and fits the categories of every slot of the type (`slot-category`); and `SetSlotFollows { group, slot, follows }`, refused for a slot the template lacks (`unknown-slot`).
  - **Replacing a slot type** (`replaceSlotType` in the authoring layer) sets its article and puts that article, in one step, in every filled slot of the type whose flag is on, where the old one stood and facing the same way. Empty slots stay empty, and slots whose flag is off keep their article.
  - **Replacing one article** (`replaceArticle`) puts the new article where the old one stood, in the same slot, and turns that slot's flag off, unless the new article is the slot type's own, which turns it on. An article in no slot is replaced in place too, keeping its group.
  - **Following again** (`followSlotType`) turns a slot's flag back on and, if its article differs, replaces it with the slot type's article, as one step.
  - **The follows flag belongs to the article in the slot** (decided with the owner 13 Dec 2026, after review). When the article leaves its slot or is deleted, the flag turns back on. An article joining a slot (`AddToGroup` with a `slot`) follows if it is its slot type's article, or the type has none; an article of another type joins with its flag off. The core sets this, so every client sees the same rule.
  - **A slot alone in its slot type**, such as a set's table: replacing its article replaces the slot type's article, so it keeps following and offers no "Follow the set again" (decided with the owner, after review).
  - **Replacing a slot type** deletes all its old articles before placing the new ones, so each new article is checked only against what will stand beside it; articles already of the new type stay as they are.
  - **A replacement that does not fit is refused whole** (decided with the owner): if any new article would overlap, nothing changes and the violation is shown.
  - **In the web view** (decided with the owner): clicking an article in a template group selects it; clicking it again selects its slot type, all the articles following it, outlined together; again, the whole group. An article whose flag is off goes straight from itself to the group. With an article or a slot type selected, picking an article under Furniture replaces it, or the slot type; the palette marks which articles fit. An article whose flag is off offers "Follow the set again". Dragging a whole slot type comes later.
- **The first templates.** `dining-set@1` (dining package): the table in the anchor slot and a chair in each of six slots around it, join distance 1 m. `lounge@1` (a new `living` package for the living room, decided with the owner 13 Dec 2026): a sofa, an armchair, a coffee table as the anchor and a floor lamp from the Kenney Furniture Kit, with no code of its own. A rug is left out for now: furniture stands on a rug, but no-overlap refuses any two envelopes that meet, so a rug needs a rule of its own first. The web view lists every installed template under Sets, and every article (a type with categories) under Furniture, each placed on the floor with a click.
- **More chairs and tables** (decided with the owner 13 Dec 2026). The dining package has every dining chair, bench, bar stool and table of the Kenney kit, normalised as before (×2.25, bottom centre, lit): four more chairs (`chair-cushion@1`, `chair-modern@1`, `chair-modern-frame@1`, `chair-rounded@1`), three benches (`bench@1`, `bench-cushion@1`, `bench-cushion-low@1`), two bar stools (`stool-bar@1`, `stool-bar-square@1`) and five more tables (`table-cloth@1`, `table-cross@1`, `table-cross-cloth@1`, `table-glass@1`, `table-round@1`). Categories: tables `table` and `dining-table`, chairs `chair` and `dining-chair`, benches `bench` and `seating`, stools `stool` and `bar-stool`. A dining set's chair slots allow `chair`, so any chair fits them and a stool or bench does not. Three more templates use them: `dining-set-round@1` (the round table with a rounded chair at each of its four sides), `dining-set-glass@1` (the glass table with six modern chairs, the end ones 0.2 mm further out, as the glass table is slightly wider) and `dining-set-benches@1` (the cross table with two benches along each long side). The rest are placed one by one. The round table's envelope is a box (1.56 × 1.8 m), so no-overlap keeps chairs off its corners; that is why its set has four chairs, not six.
- **Asset tooling is shared through the dining package for now** (confirmed with the owner 13 Dec 2026, after review). The GLB reader and normaliser stay in `packages/dining` (`@space-model/dining/glb`), and the living package uses them in its tests only, as a dev dependency. A small shared package for asset tooling can replace that when a third domain needs it; it is not a domain depending on a domain at run time. The web view serves every GLB in the furniture packages' asset folders through Vite.
- **Moving a whole slot type** (decided with the owner 13 Dec 2026, "Templates: the remaining slices" card, first slice). With a slot type selected (all the articles following it, such as a set's chairs), the arrow keys and a drag move them together, each along its own facing: ↓ pulls every one back from where it faces (away from the table) and ↑ pushes every one in, 10 cm a press or 1 cm with Shift, and a drag by how far it is pulled along the facing of the article pressed, in 1 cm steps. Option/Alt + ←/→ turns each in place by the same angle (90°, with Shift 15°, as for one article). Delete removes them all, leaving their slots empty; the group and its other members stay. Each is one step, and the core refuses the whole step if any article would overlap. The articles stay in their group and slots whatever the distance: the 1 m rule for leaving and joining applies to an article moved on its own. In the authoring layer: `pushSlotType(session, group, slotType, by)` (positive along the facing), `turnSlotType(session, group, slotType, by)` and `deleteSlotType(session, group, slotType)`.
- **Breaking a template** (decided with the owner 13 Dec 2026, second slice of "Templates: the remaining slices"). Breaking up a template group, such as a dining set, leaves its articles as loose articles, each standing free exactly where it stood and facing the same way; the group itself is gone, with its slots, slot types and follows flags. It is one step ("Break up Dining set 1"), undone as one. A plain group without slots is not offered (a later slice may add it if needed). In the web view a "Break up set" button shows while the whole group is selected (the third click, or a double-click); there is no key for it. In the authoring layer: `breakTemplate(session, group)`, refused for anything that is not a group placed from a template.
- **A bookcase template** (decided with the owner 14 Dec 2026). The demo shelf's catalog has `bookcase@2`: two `side-panel@2` panels, 0.6 m apart, in slots `left` and `right` that take the category `side-panel`, with `membersMoveAlone: false` and no anchor, join distance or slot type. It is placed whole from Sets, and shelves are then added one at a time with attach; each joins the bookcase whose panel it is attached to (see "Attaching in an assembly"), as a member at the top level holding no slot, a child of the bookcase, with its pins as its children.
  - **The side panel has the category `side-panel`**, which a slot needs, so it is also an article: it is listed under Furniture and can be placed on the floor on its own (accepted by the owner).
  - **A published type or template never changes; a change is a new version** (fixed 14 Dec 2026, after review). The first version, merged in #48, gave `side-panel@1` its category in place and filled `bookcase@1` with it. A model that had installed the demo shelf before then keeps `side-panel@1` without a category, and adding catalogs installs only types missing by id, so installing `bookcase@1` there was refused as `invalid-template`, and with it every other catalog the model lacked. Now `side-panel@1` is again exactly as first published (no category), the panel with the category is `side-panel@2`, and the template is `bookcase@2`, filled with it. `bookcase@1` is no longer offered; a model that installed it keeps it.
  - **The palette lists only the newest version of a type or template** (decided with the owner 14 Dec 2026, "Bookcase template: loose ends from the second code review" card). An id `name@N` is left out of Parts, Furniture and Sets when `name@M` with a larger M is installed in the model (`newestVersions` in the web view); N is whole digits, and an id not of that form is always listed. Only what is installed hides an id: Parts lists the catalogs on offer, so in a model whose newer catalog could not be added, a part whose newer version is offered but not installed stays listed (fixed after review). Types are compared with all types, whichever list they would be in, so `side-panel@1` (a part) is not listed once `side-panel@2` (an article) is, and the demo shows one "Side panel". A model that installed `bookcase@1` while #48 was live lists one Bookcase, `bookcase@2`. Older versions stay installed: parts of them keep working, and the bill of materials still names each type in the model.
  - **The catalog says the bookcase holds its members** (`membersMoveAlone: false`, read by `movesAlone` in the authoring layer). Its panels do not move or turn on their own: a bookcase moves and turns as a whole, as the unit did before (select it with a double-click and drag it, or use the arrow keys), and a panel in it is not dragged or turned alone. Having no anchor or join distance, its articles also never leave or join by distance. An article standing free, or in a template that leaves the field out, moves on its own as before, so nothing changes for the dining and lounge templates. A first version inferred holding from the missing anchor; the owner chose an explicit field instead, so it is a choice in the data.
  - **No action moves a held article on its own** (decided with the owner 14 Dec 2026): `moveMember`, `turn` and the assembly move (`move`, `moveOn`, and so `sm move`) refuse a panel in a bookcase as `held-by-template`, whichever client asks, so not even the CLI splits a bookcase. After review (14 Dec 2026, decided with the owner), replacing does too, since it deletes the panel and unplugs every shelf pin in it: `replaceArticle`, `replaceSlotType` and `followSlotType` (when it would replace), and the slot-type actions `pushSlotType`, `turnSlotType` and `deleteSlotType`. The web view does not offer to replace a held panel; with one selected, picking an article under Furniture places it on the floor. Deleting one panel does too (decided with the owner 14 Dec 2026, after the second review): `remove`, and so Delete in the web view and `sm delete`, refuses a held panel, whose shelves would otherwise hang from loose pins. The web view's selection hint says a held panel moves and is deleted only with its unit.
  - **A bookcase is deleted whole** (decided with the owner 14 Dec 2026, after the second review). `remove` on a group that holds its members (`holdsMembers`: placed from a template with `membersMoveAlone: false`) deletes the group, its members and everything under any of them in the parent tree (panels, shelves and pins), deepest first, as one undoable step labelled "Delete Bookcase 1 with its N parts". The web view offers it: double-click selects the bookcase, and Backspace deletes it. `sm delete <bookcase>` does the same. Any other group, such as a dining set, is deleted as before: the web view does not offer it, and `remove` deletes only the group, keeping its parts standing (see "`DeleteEntity` keeps what rested on the deleted entity"). One rule decides it, `heldBy` in the authoring layer. Moving the bookcase itself moves its panels as before. Only articles (parts with categories) are held, so the shelves, which have none, still move within the bookcase by the assembly move along their hole rows, their pins plugged in at the new row, as before.
  - **Breaking up a bookcase** leaves its panels and shelves standing where they are, still mated, with the pins children of their shelves.
- Still open, on the card for later slices: dragging a whole slot type (built, see above), breaking a template (built, see above), a slot leaving its slot type to become one of its own, mating slots that snap through connectors, the third selection level (article, slot type, group), nesting templates, parts that others may stand on (a rug), filling templates in the products domain, whether a slot can be required, and what happens to placed instances when a template changes. The owner has since raised selecting the group before its members and making a template's members peers, with no anchor (see "How does selection work, and should a template's members be peers?").

## Runs along a line

Decided with the owner 14 Dec 2026, "Kitchen domain" card. Parts that stand side by side along a line, such as kitchen sections along a room's wall–floor junction, and later PAX wardrobes, share one behaviour in the authoring layer. It names no domain: what lines up follows from the catalog.

- **A type lines up in runs when it declares `run: { back, left, right }`**, naming three of its point connectors: the one it stands on the line with, and the ones its neighbours mate with on its left and right as seen facing its front. Installing a catalog refuses a run that names a connector the type does not have, a line or a lattice, or the same connector twice (`invalid-run`).
- **A run is a chain of mates.** One part of a run, its root, is mated with the line; every other part hangs on its neighbour by its side. Sliding the root moves the whole run through the mate graph, so nothing has to move several mates at once. The row has no entity of its own: it is the parts reached through side mates.
- **Snapping.** A part placed or dropped near the free end of a run on the same line joins it, hanging on that end by its side: within 30 cm of the end, or overlapping it by up to half its own width, as when dragged into the row. If its other side then comes within 30 cm of a further run, that run joins too and the three become one, the further one moving the few centimetres to meet it. Elsewhere the part stands on the line itself, and the core refuses it where it would overlap.
- **The ends of a line** (decided with the owner 14 Dec 2026: a wall's end is a hard stop): a part or row placed or moved along a line with ends stops at them, as against a front; a placement, move, reorder or insertion that would still put a part of the run past an end, such as an insertion pushing the last part through a corner, is refused as `past-line-end` (the web view says there is no room before the end of the wall).
- **Following a wall's end** (decided with the owner 14 Dec 2026): when a step changes a line's ends, such as moving, adding or joining a wall in the architecture domain, a run left past an end slides back to stand flush with it, in the same step, pushing the runs beside it on the line along as far as they must go. Runs within their line do not move, and a line that gets longer leaves them where they are. Domain actions that change lines call `keepRunsWithinLines` after their own commands. Where the runs on a line no longer fit between its ends, the step that shortens it is refused (`past-line-end`; confirmed by the owner 14 Dec 2026).
- **Inserting** (decided with the owner 14 Dec 2026): a single part placed or dropped with its back within a run's span on the same line goes into that run at the seam nearest its middle, the run's two ends counting as seams (the owner's direction, 14 Dec 2026: the drop goes onto the junction between two parts, so where it goes in is plain); the parts on one side of it yield by its width: those after it, the run keeping its first part where it is, or, where they have no room (they would run into something or past the line's end), those before it, the run keeping its last part where it is (the owner's direction, 14 Dec 2026: the side with room). Nearest the run's first end it goes in front of the run, and nearest its last end behind it, the run staying put, or, where there is no room there, the run yielding the other way. While it is placed or dragged, the web view shows the run as the core would leave it, opened to make room, with the part in the gap where it will land (decided with the owner 14 Dec 2026; this replaces showing it straddling the seam it goes into, which made sense only while the run did not open before the drop). Where neither side has room, it is refused: as `past-line-end`, or by the core where the parts would run into something. Where both sides have room, those after it yield, as before (fine for now, the owner said 14 Dec 2026; see the open question on sections held in place).
- **While dragging or placing, the row as it would be** (decided with the owner 14 Dec 2026): the view draws the model as the core would leave it after the drop or click, so a row closes up behind a section dragged out of it, and makes room for one dragged in, live; the dragged parts show only where they would go, not where they were. A drag the core refuses shows the row as it is, with the dragged parts in red.
- **Selecting and moving** (the owner's direction, the same interaction as templates): a click selects a part, a second click its whole row, a third the part again. The selected row drags or moves with the arrow keys along its wall, and joins another row dropped near its end. Moves follow the pointer along the line only, in 1 cm steps, until the part is taken round a corner (below).
- **Reordering** (decided with the owner 14 Dec 2026): any part of a row, the middle ones too, dragged or moved alone along its row swaps with a neighbour once its back passes the neighbour's back; the others shift to make room as it is dragged, and the row keeps its place. Within 30 cm of the rest of the row it stays in the row (a move that does not change its place is refused as `in-place`, and the web view simply shows nothing). Further away along the line, or onto another line, it leaves the row and the row closes up behind it, keeping its first part where it is; the part then stands, snaps or is inserted where it is taken.
- **Round a corner** (decided with the owner 14 Dec 2026): a part or a whole selected row dragged or moved so that the part's middle is nearer another line it can stand on than its own (within the 1.5 m reach) turns onto that line, with its back to it, and snaps there as anywhere else; a row keeps its parts together. This holds for every type that lines up in runs, whatever line it stands on. `slideRun` and `slideRunPart` take the new line, and `runMoveTarget` says which line and where a move in the world leads to.
- **Stopping against a front** (decided with the owner 14 Dec 2026): a part or row placed or moved along a line stops against the front of anything facing along that line, such as the last section of a row on the wall round the corner, instead of being refused; the corner itself stays empty until corner parts are built. Things facing another way are left for no-overlap to judge.
- **Deleting** a part leaves the parts beside it where they are: a side that loses its hold on the line stands on it by its nearest part. With the whole row selected, Delete removes the row.
- **Parts in runs on a line do not turn** by themselves: they stand with their back to the line, and turn only by going round a corner onto another line.
- **Runs on the floor** (decided with the owner 14 Dec 2026): with no line in the model to stand on, such as before a room is drawn, parts in runs stand on the floor and line up with each other only. The leftmost part of a row stands on its own (a transform of its own); the others hang on their left neighbours by their sides, losing their own transform (`ClearTransform`). A part is placed where it is put, facing the way set while placing. Brought within 30 cm of a row's end (or overlapping it by up to half its width), with its middle within half its depth of the line through the row's middles (45 cm for kitchen sections, and never less than 30 cm; decided with the owner 14 Dec 2026, since 30 cm proved hard to hit with no wall to line it up), or dropped where it would overlap a part of the row however far off its line (decided with the owner 14 Dec 2026, instead of refusing it as an overlap), it joins that row and turns to face its way; dropped within a row's span it goes in at the nearest seam, the parts on one side yielding as on a line. A part or whole row drags anywhere on the floor; a part dragged along its row reorders it, and one dragged away leaves it, the rest closing up and keeping its first part where it is. A whole selected row turns about its middle with the same keys as other furniture; a part in a row of several does not turn alone (`turn-the-row`). Deleting a part keeps the parts on either side where they are, those after it standing as a row of their own. Once the model has a line (a room is drawn), new parts go against the nearest wall as before; rows built on the floor stay where they are and show under Incomplete, since their backs are now required, until dragged to within 1.5 m of a wall, where they stand on it as a placed row would. Authoring: `placeFree`, `moveFree`, `turnFree`, `removeFreeRunPart` and the query `isFreeRun`.
- **Authoring:** `placeInRun` and `placeInRunNear` (against the nearest line within reach of a point), `slideRun`, `slideRunPart`, `removeRunPart` and `removeRun`, each one step; and the queries `runOf` (left to right), `runRootOf`, `neighbourOf`, `linesNear`, `runPartAlong` and `runMoveTarget`.
- **Chosen while building, confirmed by the owner 14 Dec 2026:** the 30 cm snap distance and the half-width overlap rule (10 cm proved too tight to hit with the pointer); the web view places a part against the nearest wall within 1.5 m of the pointer, and refuses it with no wall that near; the switch to another wall comes once the part's middle is nearer it than its own wall, measured to the walls' junctions between their corners (so a part dragged past a corner turns onto the next wall); replacing a part in a run from the palette is not offered yet.
- **Not built yet:** corner parts, wall cabinets above the counter, a red ghost where a part is refused, runs in the CLI, and water points (see the card "Water points in the architecture domain").

## Products domain: catalogs behind an API

Decided with the owner 13 Dec 2026 ("Products domain: catalog loading behind an API, micro front ends later" card, first slice).

- **A `products` package loads the catalogs and their assets**, and clients reach them only through it, so no client imports a domain package. Only `products` (and through it the server) imports the domain packages. Ground rule 2 is unchanged: `core` and `authoring` still import no domain, and `products` is used by clients and the server, not by them.
- **Clients use an in-process products SDK** (owner, 13 Dec 2026): a small interface the client includes, such as "the catalogs on offer", "this catalog" and "the asset of this type for this purpose". Apart from that interface the client knows nothing of how catalogs and assets are distributed, whether by a call to a server, static files on a CDN, or data bundled in-process. The transport is chosen when the SDK is set up, not by the client's code.
- **The first transport is HTTP from the server** (decided with the owner), read-only. It fits the OpenAPI contract and generated SDKs planned for phase 6. The local demo without a server sets up the same SDK with the catalogs in-process.
- **The API is static files** (following from the owner's direction on CDNs, below): an index of the catalogs on offer, one file per catalog version, and each asset at a path made from its content hash. A published file never changes; a new catalog version gets a new file. The server serves them now; a CDN can serve the same files later with no change to clients.
- **Catalogs and assets stay in the domain packages** (decided with the owner) as JSON and GLB files; `products` registers them. Object storage addressed by content hash comes later.
- **A model gets the catalogs it lacks when it is opened** (decided with the owner). A client compares the model with the catalogs on offer and sends one step installing what it lacks (`addCatalogs` in the authoring layer: an `InstallCatalog` per catalog with only its missing types and templates; a newer version of a type is a type of its own), labelled like "Add catalog dining". Like the scene's own install, it cannot be undone, since the core never takes types away (see "Undo"), so the actions before it can no longer be undone either. This fixes shared models made before a catalog was added. What happens to a type already used in the model when its version changes stays as the core has it.
- **In this slice:** the `products` package (the SDK in `@space-model/products`, publishing in `@space-model/products/publish`, the only module that imports domain packages; from 14 Dec 2026 `@space-model/products/modules` also does, re-exporting the domain modules and their actions, see "First room from a corner"), the server serving the published files under `/products/`, the web view loading its catalogs and asset addresses through the SDK from `products/` beside the page (served by the Vite dev server in development and written out with the build), the CLI taking its catalogs from the SDK with files published in-process, and the web view adding missing catalogs to a shared model when it opens it. The CLI does not add missing catalogs yet. The web palette's parts are the types without categories, and its sets and furniture the templates and articles, whatever catalog they come from.
- **The published files** (built 13 Dec 2026): `index.json` lists `{ name, file }` per catalog; a catalog's file is `catalogs/<name>.<hash>.json`, holding the catalog and its assets as `{ type, purposes, file }`; an asset is `assets/<hash>.<ext>`. Hashes are the first 16 hex digits of SHA-256 of the contents, so the same bytes always get the same path. The server sends the index with `no-cache` and everything else as immutable. **Not in it:** filled template instances, search, prices, micro front ends.
- **Which catalog versions a client gets is configuration, not client code** (owner, 13 Dec 2026). In this slice it is fixed: the latest version of every registered catalog. Later it is set in the back office, probably per market and catalog (for the living room in one market, this version of the catalog carries the products on offer there), and the SDK is set up with the market or solution, not with versions.
- **Long-term direction from the owner** (13 Dec 2026), not built in this slice:
  - **Markets** come later, but the authoring tool must allow for them early, so catalogs differ between markets with as little duplication as possible (a shared catalog and what each market adds, leaves out or changes, rather than a copy per market). Still open: what a market may change (the products on offer, prices, labels, assets) and how a model made in one market opens in another.
  - **A back-office tool for authoring catalogs**, including the templates in them (see the card "Catalog authoring tool").
  - **Catalogs pushed out to a CDN.** A solution's catalogs are published to a CDN so planning keeps working as long as the CDN is up, without a round trip to the origin server. This is why the API is static, immutable files.
  - **Clients keep working offline.** A client that loses its connection to the server keeps planning on its own copy of the model, and sends its log of changes when it reconnects. Still open: how its actions are merged with what others did meanwhile (today the server re-runs a write built on an old log once, and refuses it if it no longer applies), and what the user sees when one is refused.

## Assembly domain: modular storage

Modular storage is the first domain because it exercises the hardest parts of the core with simple, mostly box-shaped geometry: connectors, mates, types, composite types, behaviours, drag interaction, bill of materials and instructions.

The domain defines part types with connectors, connection kinds (fixed, sliding, snapping) and the system's lattice. A catalog of real parts is data loaded into the domain, not code.

Example rules expressed as behaviours on part types:

- A shelf spans exactly one standard width.
- A rail must be mounted to a wall surface (through the wall–floor junction or another of the room's connector kinds; see "Placing things against the room").
- A bracket has a maximum load.
- Parts may not overlap.

A subassembly, such as one shelving column, is a non-physical group entity and can be saved as a composite type. Once rooms exist, storage is placed into them by mating a connector at the back of its frame, at floor level, with the linear wall–floor junction of a room, which tests whether the two domains truly share one core.

## Furniture domain: dining

Decided with the owner 11 Dec 2026. Furniture domains are split by room, and `dining` is the first: a dining table and its chairs, as a package of its own (`packages/dining`) next to `storage`. It depends on `core` and `authoring` only, as every domain does. It is the first domain whose parts are drawn with real assets rather than boxes, so it tests the asset path (R15) as well as a second domain on one core.

- **Free-standing on the floor.** A table has no connectors to the room yet. It is placed and moved like a storage unit, anchored and sliding along the floor; no-overlap keeps it clear of other parts. Placing it against a wall waits for the architecture domain.
- **Chairs are placed in relation to the table, not mated to it** (revised with the owner 11 Dec 2026; an earlier version of this section made chairs supporting parts on `required` connectors). A table type may offer suggested spots for chairs (position and yaw relative to the table); they are suggestions, not connectors, so a table without chairs is not incomplete. The spots, and what a dining set contains, are the dining package's own data beside its catalog, not fields of the core's catalog types (decided with the owner 12 Dec 2026): only the dining action that places a set reads them, and the core's catalog format stays as it is.
- **A dining set is a group of siblings** (decided with the owner 12 Dec 2026). The table and its chairs are siblings in a group, built like an assembly (see "Assemblies"): the group is the transform parent of each of them, so a chair's transform is relative to the group, not to the table. Selecting the group (a double-click in the web view) and moving it moves every part in it. With only a chair selected, dragging it changes its position and yaw within the group, which is its relation to the group. The table anchors the set: dragging the table, even when it alone is selected, moves the whole group.
- **A dining set is placed as a whole** (decided with the owner 12 Dec 2026). Adding a dining set adds the group, the table and a chair at each of the table's suggested spots in one action. Chairs not wanted are deleted afterwards.
- **A chair leaves at 1 m and rejoins within 1 m** (decided with the owner 12 Dec 2026). The distance is from the chair's origin to the nearest point of the table's footprint, on the floor. A chair dropped further than 1 m from its table's footprint leaves the group and becomes a free-standing entity, keeping its world position. A free-standing chair dropped within 1 m of a table's footprint joins that table's group. Leaving sends `RemoveFromGroup` and `SetParent` without a parent; joining sends `AddToGroup` and `SetParent` to the set.
- Still open: how chairs rearrange when the table stands against a wall (see "What can a room change in a model placed in it?").
- **Rules of its own** are expected as behaviours, such as room to pull a chair out behind the table edge (about 75 cm). None is decided yet.
- **Assets.** Low-poly glTF binaries (`.glb`) from the Kenney Furniture Kit, which is CC0, used as the proxy and real-time representations. For now they live in the package, served to the web view by Vite, with a small manifest naming the file for each type version and purpose; object storage addressed by content hash comes later. Each asset is normalised to the type's origin and front (see "Units and precision"), and a test checks that it fits the type's envelope within a tolerance. The web view shows the bounding box until the asset has loaded, as "Resolution and fallback" describes.
- **The first assets** (decided with the owner 12 Dec 2026): `table.glb` and `chair.glb` from the Furniture Kit 2.0, one wood material each. The kit is not in metres and its origin is at a corner, with the front already facing +z. Each asset is normalised by a uniform scale of 2.25, the same for the whole kit so its proportions stay as drawn, and a translation to the bottom centre. The kit's unlit materials (`KHR_materials_unlit`) become ordinary lit ones, so the furniture shades under the scene's lights like the box parts. The type envelopes are taken from the scaled assets: the table 1.89 × 0.74 × 1.0 m (width × height × depth) and the chair 0.45 × 1.06 × 0.45 m. Only these files, the manifest and Kenney's licence are kept in the package (`packages/dining/assets/`), not the whole kit; the owner downloads the kit, since kenney.nl refuses automated downloads.
- **Built 12 Dec 2026: the catalog and assets.** `packages/dining` has the catalog (`table@1`, `chair@1`, each with no-overlap), its own data beside it (`catalogs/dining-sets.json`: six suggested chair spots for the table, two on each long side and one at each end, each chair facing the table with its front touching the table's edge, and `dining-set@1`, the table with a chair at each spot), and the assets with their manifest (`assets/manifest.json`: type version, purposes, file, source and licence) and Kenney's licence. A script, `pnpm --filter @space-model/dining normalise-asset <input.glb> <name> [scale]`, normalises a model: it changes only the GLB's JSON (a scale and translation on the root nodes, and the unlit extension removed), so it needs no glTF library. Tests check that each asset fits its envelope within 5 mm and stands at the bottom centre, that the six chairs fit around the table without overlapping, and that the data names only types in the catalog.
- **Built 12 Dec 2026: the actions.** They live in the dining package (`src/actions.ts`) on a domain-neutral hook in the authoring layer, `act(session, run)`: `run` sends a domain's commands to a fork and gets new entities from a maker that gives ids and labels as `attach` does (a group is labelled with its name and the lowest free number, such as "Dining set 1", with or without a source of ids), and the commands are recorded as one step that undo takes back whole. `placeDiningSet(session, set, transform)` adds the group at the transform, the table at its origin and a chair at each spot, all children and members of the group, as one step ("Add Dining set 1"); the core refuses it if anything overlaps. `moveChair(session, chair, transform)` takes the world transform the chair is dropped at. The set it then belongs to is its own if the drop is within 1 m of its table's footprint, otherwise the set whose table is nearest within 1 m (the lower id on a tie), otherwise none (decided with the owner 13 Dec 2026: a chair stays with its own table while it is near enough, even if another table is nearer, so a small nudge between two close tables never switches sets). Staying sends `MoveEntity` relative to the set; leaving sends `RemoveFromGroup` and `SetParent` without a parent at the world transform; joining sends `AddToGroup` and `SetParent` to the new set. `dragTarget(model, entity)` says what a drag moves: the set for a table in one, otherwise the entity itself. The web view uses them (see the next point).
- **Built 13 Dec 2026: the web view.** Decided with the owner 13 Dec 2026: the demo installs the shelf catalog and the dining catalog in one model, so the bookcase and the furniture share a scene, and new shared models get both; shared models made before that have only the shelf parts and offer no dining set. The palette lists the shelf parts under Parts and the dining set under Furniture. Picking the set shows it as a ghost where the pointer is on the floor, red where the core refuses it, snapped to whole centimetres and facing +z; a click places it, and Esc puts it down (decided with the owner 13 Dec 2026; turning came later, see "Turning furniture"). A chair is dragged, or moved with the arrow keys, along the floor in 1 cm steps and keeps its facing (decided with the owner 13 Dec 2026; turning came later, see "Turning furniture"); where it is dropped decides through `moveChair` whether it stays, leaves or joins a set, and the status says which. Selecting the table and dragging it moves its whole set. The table and chair are drawn by their GLBs, found through the manifest (`packages/web/src/assets.ts`) and served by Vite; until a GLB has loaded the part is its envelope box, and ghosts and parts faded during a drag stay boxes. The box stays as the pointer's invisible target, outlined when the part is selected. The bill of materials counts the whole model.
- **Revised 13 Dec 2026: the dining set is a template.** The chair spots and the set moved from `catalogs/dining-sets.json` into the dining catalog as the template `dining-set@1`, the table and chair got categories, and `placeDiningSet`, `moveChair` and `dragTarget` gave way to the generic actions in the authoring layer (see "Templates: recurring arrangements in catalog data"). The behaviour is the same, except that a chair joining a full set now joins it at the top level, holding no slot, and a chair returning to a set takes the empty slot nearest where it is dropped.
- **Turning furniture** (decided with the owner 13 Dec 2026, "Turn sets and articles in the web view" card). In the web view, Option/Alt + ← turns the selection 90° anticlockwise seen from above, and Option/Alt + → 90° clockwise; with Shift as well, 15°, as Shift makes the arrow keys' moves fine (the owner first chose Shift + ←/→, which already moved in 1 cm steps, and then this). Each press is one step and one undo step, like the arrow keys that move it, and adds to the facing it has, so a turn never snaps to a multiple. What turns is what the arrow keys move: a set (its table or the group selected) turns about its group's origin, which is where the anchor stands, so the table turns about its own middle and the chairs go round it; an article on its own, or one in a set, turns about its own middle (its origin, at the bottom centre) and stays where it is, so it keeps its set; the bookcase unit turns about its origin. The core refuses a turn that would overlap something, and the view says so, as for a move. While a set or article is being placed, the same keys turn the ghost, and a click places it at that facing; the next placement starts facing +z again. The authoring layer's `turn(session, entity, by)` does it as one step labelled "Turn …": a group, such as a set for its anchor, through `move` with the new yaw, an article through `moveMember` at its own position; anything else is refused as `not-turnable`. A chair in its spot touches the table edge, so any turn but a quarter turn swings a corner of its box into the table and is refused; it is pulled back from the table first, as with a real chair (found while building, 13 Dec 2026; the boxes stand in for the furniture's shape).

## Furniture domain: kitchen

Decided with the owner 14 Dec 2026, "Kitchen domain" card. The `kitchen` package is data and assets only, like `living`; its sections line up along walls by the authoring layer's runs (see "Runs along a line").

- **The first slice is the base sections** of the Kenney Furniture Kit: `base-cabinet@1`, `drawer-cabinet@1`, `sink-cabinet@1`, `stove@1`, `stove-electric@1` and `fridge-built-in@1`, each with categories `kitchen-section` and what it is (`cabinet`, `sink`, `stove`, `fridge`, `appliance`). Upper cabinets, hoods, corner cabinets, freestanding fridges and countertop appliances wait for wall-height and corner connectors.
- **Scaled by 2.0, not the kit's 2.25** (decided with the owner): every section is 0.86 m wide and 0.9 m deep with its counter at 0.9 m (the sink 0.98 m with its tap, the fridge 1.74 m). Normalised as before: bottom centre, front at +z, lit materials.
- **Connectors:** `back` at the middle of its back at floor level, of kind `wall-floor-back`, which mates with architecture's `wall-floor-junction` by kind name only, so the kitchen package does not depend on architecture; `left` and `right` at the middle of its sides at floor level, of kind `kitchen-side`, mating each other. Each section has no-overlap.
- **In the web view** the sections are listed under Furniture; picked, a section stands with its back to the nearest wall within 1.5 m of the pointer.
- **Asset tooling** still comes from the dining package, as a dev dependency in tests, as for `living`. With this third furniture domain, the shared asset-tooling package foreseen under "Furniture domain: dining" is due; not done in this slice.

## Commerce domain: articles and packages

Parts in the model and articles that can be purchased are different things, connected by a mapping. The design is made of parts; what to buy is derived from them.

### Concepts

| Concept | What it is | Example |
| --- | --- | --- |
| Part type | What the model places and connects | Side panel, door, hinge, shelf pin |
| Article | A sellable unit with an article number (SKU) | A wardrobe frame |
| Article composition | The part types an article contains, with quantities | Frame: 2 side panels, 1 top, 1 base, 16 shelf pins |
| Package | A physical box an article ships in; one article may need several | Frame ships in 2 packages |

The relationships are many-to-many with quantities. One article contains several parts, a pack contains multiples of the same part, and one part type may be sold in several articles, such as in a set and as a spare part.

### Placing an article

When a user adds an article, it expands into its contained parts as separate entities, each with its own connectors and behaviours, so a door can be hung on a frame on its own. The parts keep a link to the article instance they came from, as a logical membership. Parts included in an article but not placed, such as spare screws, stay on that membership.

### Deriving the shopping list

A shopping list is a projection over the design's bill of materials. It covers the parts with articles, rounding up to whole packs and reporting surplus: 6 shelf pins needed, sold in packs of 8, gives 1 pack and 2 spare. Where the user chose a specific article, that choice is kept; elsewhere the projection picks articles by a rule such as lowest price or fewest articles.

### Market context

Assortment, prices and availability vary by market and over time, so they are not stored in the design. Like assets, they are resolved when the projection runs, for a given market. A part type with no current article is flagged as not purchasable in that market rather than blocking the design.

Article data, compositions and packages are catalog data, versioned like part types and loaded into the domain, not code.

## Architecture domain: rooms and construction

Revised with the owner 13 Dec 2026, in a discussion ahead of the phase 4 card. Rooms are authored first and may stay open; walls emerge from them as more becomes known. The domain's friendly actions compile into core commands. How the user works with the model must stay flexible: a client may limit what it offers to make a gesture easier, such as walls that are always vertical, but the model is never limited by that.

### Surfaces are planes

- **A surface is a plane in the space** (decided with the owner 13 Dec 2026). Walls, floors, ceilings and any other surface of a space are planes in the space's own frame: a normal and an offset, the normal pointing into the space. A plane has any orientation; walls are not assumed to be vertical, nor floors level.
- **Each plane is an entity with an id** (decided with the owner 13 Dec 2026), whose parent is its space. Openings (doors, windows) are children of the plane that hosts them.
- **A plane has a role** (proposed 13 Dec 2026): floor, wall, ceiling and so on, stored rather than read from its normal, since a wall may lean and a ceiling may slope. Connector kinds such as the wall–floor junction depend on it.
- **Corners, edges and measurements are derived** (decided with the owner 13 Dec 2026). Where two planes meet there is an edge (see "Which planes meet: edges"), such as a corner between two walls or the junction of a wall and the floor; where three meet, a point. Until another plane bounds it, a plane extends without end, so a space can be just one corner, with its walls and floor running on indefinitely. A measurement only exists once intersecting planes give it ends.
- **A space need not be closed** (decided with the owner 13 Dec 2026). Closed, partially known and unplaced are computed statuses, shown like the incomplete list, never validation errors.
- **What a measurement is** (proposed 13 Dec 2026): the distance between two parallel planes (a room's width), or the length of an edge between the two points that end it (a wall's length). Stating a measurement is an action that moves a plane (for example the one opposite), and may record whether it was measured, estimated or assumed (see "Partial knowledge").

### Which planes meet: edges

Decided with the owner 13 Dec 2026. The planes alone do not say what the room is: the six wall lines of an L-shaped room cut its floor into a grid of cells, and the room is three of them, which no set of planes or point inside can tell. So which planes meet is stored, and the geometry is derived from it.

- **An edge is an entity** whose parent is the space. It holds the two planes that meet (`planes: [a, b]`) and `corner: "convex" | "concave"`, which says which half of each plane is the surface: at a convex corner each plane stops at the other, at a concave one (the inside corner of an L) each carries on past it.
- **The flag is stored because the normals cannot tell.** At a convex corner and at a concave one the two planes face the same ways (with walls x = 0 facing +x and z = 0 facing +z, the room is the quarter x > 0, z > 0 in one case and the three other quarters in the other); only which halves are the walls differs. Once a face is bounded all round, its outline is a polygon and the geometry does tell, so the domain checks the flag against it then and reports a mismatch as a warning, like a mismatch of measurements.
- **Derived, not stored:** an edge's line (where its planes intersect) and its ends (where other edges cut it, or none, so it runs on without end); corner points, where three planes meet pairwise through edges; a face's outline, the edges around it in order; and an edge's connector kind, from the roles of its planes, such as `wall-floor-junction` for a wall and a floor, the linear connector storage mates with.
- **A plane entity is one connected face.** Two pieces of wall in one geometric plane, such as either side of a niche, are two planes, so two planes meet in at most one edge. Keeping such pieces coplanar can come later as a constraint.
- **Rules:** an edge's planes belong to the same space and are not parallel, or the action is refused; deleting a plane deletes its edges in the same action; moving a plane keeps its edges and changes only the derived geometry, and a move that makes an edge's planes parallel is refused. Connecting two rooms is not an edge: it creates a wall between spaces (see "Connecting rooms").
- **Why an entity, not data on the planes:** a mate to the junction names a real entity and connector rather than a pair of planes; the edge can carry things of its own later (a skirting board, a measured length); and nothing has to agree across two entities, as "A meets B" written on both planes would.
- **Naming:** "edge" is the entity inside a space; "junction" stays for where physical walls meet in a storey's graph, and in connector kind names such as `wall-floor-junction`.

### Walls emerge when rooms connect

From inside a room the user knows a wall's inner face, not its thickness, so a wall plane is a surface only. The thickness of walls is ignored until rooms start to be connected (decided with the owner 13 Dec 2026). A physical wall element, with thickness and a wall type, is created when the room on the other side is connected or the thickness is stated. Across rooms, walls and their junctions form a graph per storey, so moving one moves all connected walls.

### Connecting rooms

Connecting two rooms states that two wall planes are the two sides of one wall, or that a door joins them. This is a mate in core terms. It aligns the rooms' frames, creates the shared wall and records any mismatch between measurements as a visible warning instead of rejecting the command. Which room moves depends on the order the user picked them in: the one picked first stays where it is (decided with the owner 13 Dec 2026).

### Placing things against the room: linear connectors

Decided with the owner 13 Dec 2026, for the phase 4 exit (a rail on a wall):

- **The core gets a linear connector**: a connector that is a line rather than a point and frame, infinite or a segment once planes bound it. A point connector mated to it may slide along it; where along the line it sits is stored on the mate. Built 13 Dec 2026 (see "Linear connectors").
- **The architecture domain exposes connector kinds** for the edges of a space, such as `wall-floor-junction`, running along the line where a wall plane meets a floor plane.
- **Storage meets the room through the kind's name only.** A storage frame has a connector at the back, at floor level, compatible with `wall-floor-junction`, and mates with the junction. The storage domain knows the naming convention of architecture's connector kinds and nothing else of it, so neither domain imports the other. This answers, for the wall, the question of which domains others may depend on: they meet through shared connector kinds (see "Which domains may other domains depend on?").
- Proposed with it, for the core: such a mate keeps the frame upright (see "Gravity is special"): its up is the world's up, its back faces the wall's normal flattened to horizontal, and its connector sits on the junction line, sliding along it, so on a sloping floor it rises as it slides. A junction's connector is derived from the planes, not declared on a type in a catalog, so the core needs a way for a domain to supply connectors worked out from an entity's own data, and they move when the planes move; whatever is mated to them follows by walking the mate graph from the anchored space.
- **Corner connectors** (decided with the owner 14 Dec 2026). Where two walls and the floor meet, the architecture domain derives a point connector, so a corner cabinet can be mated into the corner:
  - **It is on the edge between the two walls**, at the end where that edge meets the floor. A corner point is not an entity of its own (see "Which planes meet: edges").
  - **Only at convex corners**: an ordinary room corner, whose angle inside the room is below 180°. The inside corner of an L-shaped room (a concave edge, 270° inside the room) gets none, since no corner cabinet fits there.
  - **The connector kind says the angle**, such as a 90° corner, so a 90° corner cabinet fits only a 90° corner. A corner of any other convex angle gets a kind of its own. The exact kind names, and how an angle that is not a whole number of degrees is named, are left to the architecture package's card.
  - **It faces into the room**, splitting the corner in half, so a corner cabinet's back sits in the corner and the part stays upright (see "Gravity is special").
  - **With the lines:** a corner cabinet mates with the corner, and the cabinets beside it slide along the two wall–floor junctions that meet there. Nothing has to be mated at the corner and slide along a line at once.

### Gravity is special

Decided with the owner 13 Dec 2026. Everything the core places stands upright; everything tilted is a surface or lies in one.

- **The core places things upright: a position and a yaw.** `Transform` keeps `{ position, yaw? }`. Furniture and storage stand upright under gravity even against a leaning wall or on a sloping floor, and spaces share gravity, so connecting rooms only turns about the vertical and moves. A tilt that does not match across a connection (one room's wall measured leaning, its other side not) is a measurement mismatch, shown as a warning.
- **A plane has no `Transform`.** It is a normal and an offset in its space's frame.
- **Things in a surface are placed in the surface's own 2D coordinates** by the domain that owns it. An opening stores its position `(u, v)` and size in its plane as architecture data; its frame in the world, tilted or not, is derived by the domain.
- **A plane's axes:** u runs horizontally along the plane and v up its slope; for a level plane (a floor or a flat ceiling) u follows the space's x axis. Openings in floors and ceilings, such as a stair opening or a skylight, use the same rule.
- **An opening is a child of its plane without a core transform.** It moves and is deleted with its plane through `parent`, but the core does not place it, so the core needs a way to let a domain supply where an entity is (today `SetParent` without a transform is refused as `transform-required`). This belongs with the domain extension mechanism, next to derived connectors, and views ask the domain for such an entity's frame.
- **When full rotation comes to the core:** when a catalog part must sit tilted and take part in mates or no-overlap, such as a solar panel mated on a roof, or a roof window that is a product with connectors rather than a hole. Until then a product fitted into a tilted opening is drawn by the view from the opening's derived frame.

### Openings, floors and types

Doors and windows are hosted by a plane, as its children, with a position in the plane's own coordinates (see "Gravity is special"). A door also creates a connects-to relation between the two spaces. Floors are planes like walls; a slab's thickness, like a wall's, comes when storeys or rooms below are connected, and snap-to-floor uses the floor plane. Wall, door and window types carry shared properties such as thickness, layer build-up and fire rating. Construction elements store parameters only; geometry is generated from them.

### Domains register their own components and behaviours

Decided with the owner 13 Dec 2026. Architecture is the first domain that needs state and code of its own, and the core must not know rooms (ground rule 2), so a domain hands the core one module, and every editor is created with the modules it needs.

```ts
interface DomainModule {
  name: string;                                          // "architecture"
  components: Record<string, (value: unknown) => Json>;  // parse and validate, by component name
  behaviours?: readonly Behaviour[];                     // such as keeping an opening in its plane
  connectors?(model: Model, id: EntityId): readonly DerivedConnector[]; // such as an edge's junction
  place?(model: Model, id: EntityId): Transform | undefined;            // relative to its parent
}

createEditor({ actor, modules: [architecture] })
```

- **One component per concept, namespaced.** `Components` gets `ext?: { [component: string]: JSON }`, keyed by names such as `architecture/plane`, `architecture/edge` and `architecture/opening`, so what an entity is still follows from its components. The core's `set` and `unset` changes carry them, so the log and replay are unchanged.
- **A command of its own.** `SetDomainComponent { entity, component, value? }` sets one entry, or removes it when `value` is left out, and `CreateEntity` can take entries too. The core runs the module's parse function on the value, then the behaviours as usual.
- **Placement and connectors.** The placement solver asks a module where an entity it places is (an opening; see "Gravity is special"), and connector lookup adds a module's derived connectors (an edge's junction line). Connector kinds, such as `wall-floor-junction`, stay catalog data.
- **Pure.** Everything in a module is pure and deterministic, as behaviours are (ground rule 4).
- **Without the module, an editor reads but refuses to write.** Replay applies stored changes without running code, so a model with architecture data loads, shows its basics and keeps its log in any editor. Writing a component of a module the editor does not have is refused as `unknown-component`.
- **Modules are code bundled when clients and the server are built**, re-exported from `products`, so clients still reach domains only through `products`. The server loads the modules it validates with; it still knows no catalogs, but it does know domain code. Loading module code at run time, as catalogs are, is left open (see the open questions).
- **The server's verdict wins** when a client and the server run different versions of a module, as for any optimistic action: a refused action is taken back and the client is told. Stored data does not shift, since the log keeps effects. A version handshake can come later if mismatches turn out to be common.
- **The model carries the editor's modules** (decided with the owner 13 Dec 2026, when the mechanism was built), as a read-only `Model.modules`. It is code, never serialised, logged or compared: two models are compared by their data. Behaviours, projections, `worldTransform` and connector lookup take only a model, so they see domain placement and derived connectors without new parameters. Forks keep the modules; a model replayed without them has none.
- **`place` gives an upright frame relative to the entity's parent** (decided with the owner the same day), standing in for the transform it lacks, and the solver places the entity from its parent as any child. A frame in the world would make a module ask where the parent is, which runs the solver, which asks the module again. This holds for planes too, which have no transform: a plane's frame is, for example, its foot point facing its normal flattened to horizontal, and an opening's (u, v) maps into its plane's frame with its tilt dropped. The true tilted frame stays a query of the domain that views ask (see "Gravity is special"). The module is asked only for an entity with a parent and no transform; a transform wins. `place` must not ask where entities are.
- **Details settled with the owner the same day** ("Yes, all eight"):
  - A derived connector is `{ name, kind, frame }`, its frame in the entity's local axes as a catalog connector's is, and it may be a line (see "Linear connectors"). Connector lookup tries the entity's type first, then the modules, and a derived connector can be mated with `Connect`. A derived connector named like one of the entity's type is refused as `connector-name-clash`, never hidden: writing the component that derives it is refused, and so is looking it up in a model that came to have one another way.
  - A module's parse function throws on a bad value; the core refuses it as `invalid-component` with the message and stores what the function returns. `SetDomainComponent` without a value on a component the entity does not have is refused as `component-not-set`.
  - A `set` change replaces `ext` as a whole, as it does `slots`; removing the last entry unsets `ext`.
  - `createEditor` throws on two modules with the same name, a component name that does not start with its module's name and a slash, or a behaviour name registered twice (modules' behaviours join the registry).
  - `CreateEntity` with a parent and no transform is accepted when a module places the entity in the model the command makes; `SetParent` without a transform on such an entity leaves it without one, instead of keeping its world position.
  - `SetDomainComponent` concerns the entity and everything whose placement it changes: its children and what is mated to its derived connectors, so behaviours such as no-overlap judge them.
- **Module rules per component** (decided with the owner 14 Dec 2026, building the first room). A module can name behaviours for its components, `rules: { "architecture/edge": [{ type: "architecture/edge" }] }`, and the core runs them for every entity holding that component, after its type's and its own, as if attached; also for an entity a `CreateEntity` or `SetDomainComponent` is giving the component. A domain's rules can then not be skipped by a command sent without them, and entities with no catalog type, such as planes and edges, have rules at all. `createEditor` throws on rules for a component the module does not have, and on a rule that is not a registered behaviour or whose parameters are invalid.
- **Templates stay in the core and authoring layer.** Templates, slots and slot types name no kind of thing and are shared by every furniture domain, like groups and mates. The rule of thumb: a concept that can be explained without naming a kind of thing (a room, a chair, a shelf) belongs in the core; one that cannot belongs in a domain module's components.

### First room from a corner (built 14 Dec 2026)

Built on the "First room from a corner" card, with the scope, the actions, the report, the junction's start and the CLI commands decided with the owner on 14 Dec 2026. The `architecture` package holds the domain module, a catalog of connector kinds, the geometry and the actions; clients reach it through `@space-model/products/modules`.

- **Components.** `architecture/space` is `{}` for now. `architecture/plane` is `{ normal, offset, role }`, the points p with `normal · p = offset` in the space's frame; the parser stores a unit normal (scaling the offset with it) and refuses a zero one. `architecture/edge` is `{ planes: [a, b], corner }`.
- **Where they are.** A space is an entity with a transform (its origin in the world). Planes and edges are its children without a transform; the module places them at the space's origin, so every plane and edge is in the space's frame and moves with it.
- **The rules are module rules** (see "Domains register their own components and behaviours"): they apply to every entity holding the component, whoever sends the command. An edge's parent is a space (`edge-not-in-space`); its planes differ (`edge-same-plane`), are planes (`edge-plane-missing`) of the same space (`edge-other-space`), are not parallel (`edge-parallel`) and are not joined already (`edge-exists`). A plane's parent is a space (`plane-not-in-space`); it cannot be deleted, or lose its component, while edges join it (`plane-has-edges`), nor turn parallel to a plane it is joined to (`edge-parallel`). A space cannot be deleted while it holds planes or edges (`space-has-planes`).
- **Actions** are authoring steps, each one undoable step, and take the ids from the caller: `addSpace` (a space with a level floor, `<space>-floor`, the plane y = 0 facing up), `addPlane` (any orientation and role), `joinPlanes`, and `addWall`, a vertical wall through a point of the floor facing into the space, joined to each floor of the space and, with `meets`, to another wall at the corner given (convex unless said). The edges an action makes are named `<plane>~<other plane>`, such as `w2~w1` (decided with the owner). `removePlane` deletes a plane with its edges and `removeSpace` a space with all its planes and edges, each in one step.
- **The wall–floor junction.** An edge between a wall and a floor offers a derived line connector named `junction` of kind `wall-floor-junction`. Decided with the owner: it starts at the point of the line nearest the space's origin and runs along `floor normal × wall normal`, so `along` grows left to right as you face the wall; a part keeps its place when a corner appears or the wall grows. Its frame faces into the space (the wall's normal), so a part whose back connector has yaw 0 faces into the room. Moving the wall moves what is mated to it. **Its ends** (decided with the owner 14 Dec 2026, replacing "the core does not refuse it"): once corners end the junction both ways it has `ends` at them, so a part mated past a wall's end is refused as `off-the-line` and runs stop at a wall's ends (see "Runs along a line"); until then it runs without end. Its start stays where it was, so nothing mated moves when the corners come. When a wall is moved, added or joined so that a junction gets shorter, the runs along it follow its end (see "Runs along a line"); other parts mated past an end are not moved or warned about yet.
- **What is reported** (`reportSpace`, a computed status, never an error): each wall's junction with the floor and its length once corners end it both ways; an edge's ends are the corner points where a third plane meets both its planes through edges. The space is closed once it has walls and every wall's junction ends both ways, and open otherwise. Widths are given between walls facing each other (opposite normals). A wall–wall edge whose corner flag disagrees with the walls is a warning: at a convex corner the middle of one wall's junction lies on the inner side of the other wall, at a concave one on the outer side.
- **CLI.** `sm space <model> <id> [--at x,y,z] [--yaw r]`, `sm wall <model> <space> <id> --through x,z --facing x,z [--meets <wall> [--concave]]` and `sm join <model> <a> <b> [--concave]` (the space is the first plane's parent). `sm delete` on a plane or a space goes through `removePlane` or `removeSpace`. `sm get -o text` ends with a section per space: its status, walls with lengths (or "open"), widths and warnings; a space's planes and edges are told there, not as entities of their own. They work on both targets, and the server validates with the module.
- **Every editor has the modules**: the server's, the CLI's (both targets), the client's (`Remote.modules`, passed to `follow`), the web view's, and an authoring session's (`startSession` takes `modules`).
- **Chosen while building, confirmed by the owner 14 Dec 2026:** the roles are `floor`, `wall` and `ceiling`; the catalog declares `wall-floor-junction` and `wall-floor-back`, the kind storage's back connector at floor level would have; `addSpace` always makes a floor and names it `<space>-floor`; `removeSpace` deletes everything a space holds; "closed" asks only that every wall ends both ways along the floor; widths are only between walls facing each other.
- **Not in this slice:** the web view of rooms, connecting rooms, openings, the 2D plan, corner connectors, measurements as actions, and storage's back connector.

### The 2D plan

The plan is a view of the model, and probably not the architecture domain's own (the owner, 13 Dec 2026): a horizontal cut through all geometry at a height, whichever domain it comes from. It starts in the architecture package and may move to a package of views later.

### Example session

The action names are illustrative; none is decided.

1. Create the living room, a space in its own frame, and a floor plane in it.
2. Add a wall plane: the floor and the wall meet in a junction line, both running on without end.
3. Add a second wall plane at right angles: a corner, with a junction to the floor; still open, no lengths yet.
4. Add the other walls; once the opposite wall exists the room's width is a measurement. Add a window to one wall plane.
5. Connect a wall plane of the living room to one of the hallway's: the hallway (picked second) moves, the shared wall is created with a thickness, and any mismatch is reported.
6. Mount a storage frame on the wall–floor junction and slide it along the wall.

Buildings and storeys are optional; a room can float until it is placed in one. Containment rules: walls, slabs and junctions belong to the storey; furniture belongs to a space.

### Still open

- **Drawing planes without end.** The 3D view and camera framing need finite boxes, so an unbounded plane is drawn clipped, for example a few metres past its known edges. The model keeps it unbounded.

## Clients and API

All clients speak commands and queries through one HTTP API, described schema-first in OpenAPI.

### CLI

The CLI is imperative first: each invocation is one action against a stored model, like `git` against a repository. An action becomes one or more commands in the pipeline (see "Authoring layer") and is accepted or rejected as a whole on the spot, with the violations. The stored command log is the state, so history and undo follow from it. Because the CLI includes the core, it validates and renders the text projection locally before sending anything; the server still revalidates every command. From phase 2 it talks to the API, even a local dev server, so authentication later only adds a login command and a token.

Decided 2 Dec 2026: imperative actions come first because commands are already the core's unit of change, incremental authoring is one action at a time, and a rejected action has one clear reason. A declarative mode in the style of kubectl, where the user edits a description of the whole model and the CLI diffs it against the stored model and turns the difference into commands, is the intended direction once the imperative actions work, for bulk creation, review in pull requests and test fixtures. Both end in the same commands. A declarative file could look like this:

```yaml
building: office-limhamn
storeys:
  - id: ground
    elevation: 0
    spaces:
      - id: kitchen
        footprint: [[0,0],[4,0],[4,3],[0,3]]
        height: 2.6
        connects_to: [hallway]
```

Indicative actions: `new`, `create`, `connect`, `disconnect`, `move`, `delete`, `attach`, `detach`, `get <entity> -o text`, `history`, `undo`. A declarative mode would add `apply -f` and `diff`.

#### Phase 1 CLI

The first CLI works on local files, without a server or a declarative diff. It is run with `pnpm sm <command>` (TypeScript through `tsx`; packaging comes later).

- **Model file.** One JSON file per model: `{ "version": 1, "catalogs": ["demo-shelf"], "commands": [ ... ] }`. Catalogs are named, and the CLI resolves the names against the catalogs in `packages/storage`. Commands are the intent commands in order, one per line. Loading installs the catalogs and replays the commands through the core, with behaviours. The file is the command log of the model, without the resolved changes; it is not meant to be edited by hand.
- **`new <model> [--catalog <name>]...`** creates an empty model file and refuses to overwrite one.
- **`apply <model> <commands>`** adds the commands in a JSON file (a list, or `{ "commands": [...] }`) to a model. All of them go through the pipeline first; if any is rejected, nothing is written and each violation is reported with its command number.
- **`get <model> [entity] [-o text|bom]`** describes the model, or one entity and what is in it. Without an entity it describes everything that is not inside a group.
- **`history <model>`** lists the commands applied, including the catalog installs.
- Exit codes: 0 on success, 1 for a failed operation, 2 for misuse of the command line.
- `packages/cli/examples/shelving-unit.commands.json` builds the phase 1 shelving unit.

- **Edit actions** (added 11 Dec 2026, on the local file until the server exists). Each sends its commands through the pipeline and appends them to the model file, all or nothing, like `apply`:
  - `move <model> <entity> --to x,y,z [--yaw r]` sends one `MoveEntity`. Without `--yaw` the entity keeps the yaw it has (confirmed by the owner 11 Dec 2026). `--to` and `--yaw` are refused on other actions (exit 2).
  - `disconnect <model> <a> <b>` sends one `Disconnect`; a connector is written `entity/connector`, or `entity/connector@column,row` on a lattice.
  - `delete <model> <entity>` deletes the entity and the parts that support it, one `DeleteEntity` each, as the web view does (through the authoring layer's `supportingParts`).

In phase 2 the CLI gets one action per command (such as `sm create`, `sm connect`) against a model stored on the server, with the expected-sequence check on writes. A declarative model file with `apply` and `diff` is deferred (see open questions).

#### CLI against the server (11 Dec 2026)

Decided with the owner on the "Add server-backed CLI model actions" card:

- **Both targets; a flag decides.** With `--server <url>` (or `SM_SERVER`), `<model>` is a model name on that server; without, it is a path to a local model file as before. Local files stay for tests, examples and work without a server.
- **Actions.** Every existing action (`new`, `apply`, `get`, `history`, `move`, `disconnect`, `delete`) works on both targets, and three are added: `attach <model> <type> <target>` on both, which adds a part with its supporting parts through the authoring layer's `attach`, and `undo` and `redo` on the server only, which take back or do again the last action on the model, whoever made it. Single commands such as `CreateEntity` and `Connect` stay possible through `apply`.
- **No undo on local files.** A local model file holds only the commands, without the log's actions and labels, so `undo` and `redo` are refused there (exit 2). The file format is unchanged.
- **Through the authoring layer, as one action.** On the server, each invocation follows the model's log, works its action out in an authoring session with the actor `cli`, and sends it as one labelled action built on the log it followed, as the web view does (see "Model server"). A stale write is taken in and worked out once more; undo and redo are not redone.
- **Ids and labels.** On the server, new entities get ULIDs and labels such as "Shelf 2", as from the web view, so the CLI and the browser never pick the same id. Wherever an action takes an entity, it accepts its id or its label (case ignored); a label that names more than one entity is refused with the candidates. A type is named the same way (`shelf@1` or `shelf`). In a connector, the entity is everything before the last `/`, so a label such as "Panel 1/2" can be written (`"Panel 1/2/hole@2,6"`). `get` shows labels next to ids. On a local file new entities keep readable ids (`shelf-4`).
- **Errors from the server.** A model name the server would not take is refused before anything is sent (exit 2). When the server answers with an error, the CLI says what it answered; "cannot reach the server" is only for a server that does not answer.
- **Starting a model on the server** installs its catalogs as the model's first action, "Set the scene"; at least one `--catalog` is needed, and a name already taken is refused.
- **History on the server** groups the commands by action, each headed by its label, actor and, from 12 Dec 2026, the application (left out when it is the actor's own name) and the minute the server accepted it, such as `Attach Shelf 1 with 4 supporting parts (cli, 2026-12-12 14:03 UTC)` or `Move Shelf 2 (web-ab12 in web, 2026-12-12 14:05 UTC)`. Entries stored before then show the actor only. On a local file it lists the commands as before.
- **One client for the server.** How a client opens a shared model, sends an action built on the log it followed, redoes it once when stale, and sends undo and redo lives in `packages/client` (`@space-model/client`), used by the web view and the CLI. It depends on the core and the authoring layer, never on a domain. The web view adds its event stream on top. The ULID maker is in the core as a pure function of a time and random bytes, which each client supplies.

### Model server (11 Dec 2026)

`packages/server` is the first slice of phase 2, built on the "Two browsers edit one model" card with the owner's choices: a Hono server that keeps each model's log and broadcasts it, so two browsers edit one model. It has no login yet. It is run with `pnpm server` (port 8787, or `PORT`).

- **One server gives the page and the API** (decided with the owner 11 Dec 2026). Besides `/api`, the server serves the built web view (`packages/web/dist`, or `SM_SITE`) at its root, if it has been built, so one process on one port is enough: `pnpm start` builds the web view and starts the server, and the page is at `/?model=<name>`. Paths under `/api` never fall through to files. In development the Vite dev server serves the page instead and passes `/api` on to the server.

- **The server knows no domain.** It runs the core, with no catalog or domain package: a model starts with whatever the first client sends, and every action is checked by the core against the types already in the model.
- **Storage is a file per model**, `<name>.jsonl` with one log entry per line, in `packages/server/data` (git-ignored) or `SM_DATA`. A model is loaded by following its stored log. Snapshots wait until loading gets slow.
- **Model names** are 1 to 64 lower-case letters, digits and dashes, starting with a letter or digit.
- **API.** `GET /api/models/:name` returns `{ entries }`, the whole log (404 if there is no such model). `POST /api/models/:name/actions` takes `{ after, actor, application, label, commands }` or `{ after, actor, application, history: "undo" | "redo" }`, where `after` is the length of the log the client built the action on. It answers 200 with the new entries, 409 with the entries the client has not seen when `after` is behind, 422 with the core's violations, 404 for a model that does not exist (unless `after` is 0: that creates it), and 400 for a body that is not an action. `GET /api/models/:name/events?after=n` is a server-sent event stream: each accepted action arrives as one `entries` event, after the entries following `n`.
- **Every accepted action is stamped** (decided with the owner 12 Dec 2026, "Persist the log" card). Each entry the server stores carries `at`, the time the server accepted the action in UTC ISO 8601 (the same on all its entries), and `application`, the application the client says it sent it from (`web` or `cli`). The time is the server's clock, never a client's; the core has none. A write must name its `application` (1 to 64 characters, as `actor`), or it is answered 400, saying that a client built before then must be reloaded or updated. Until there is login the actor stays as it is (`cli`, or `web-` and four characters for a browser tab); with login it becomes the user. Logs stored before stamping load unchanged, without `at` or `application`. Local model files keep plain commands, so they have no stamps.
- **One write at a time per model.** Writes to a model are queued, tried on a fork of its editor, stamped and followed on another fork, stored, and only then kept and broadcast. Storage that fails leaves the model as it was. A model not yet in memory is loaded once, however many requests ask for it at the same time, so no request ever holds an editor behind the others.
- **A stale write is refused, then redone once by the client** (decided with the owner 11 Dec 2026). The server never rebases an action: the client, told what it missed, takes it in and works the user's action out again from there, then sends it again. A second refusal, or a core violation, is reported to the user. Undo and redo are not redone, since they would act on an action the user has not seen; the view catches up and says what undo would now take back.
- **Every client follows the server's log** (decided with the owner 11 Dec 2026). A client's editor holds exactly the server's entries, appended through `follow`, so its model is the server's. It never keeps a local action the server has not accepted in that editor; the web view shows its pending actions on a fork of it (see the next point).
- **Pending actions are shown at once** (decided with the owner 13 Dec 2026, "Confirm optimistic commands with the server" card). The client's followed editor still holds exactly the server's entries; what the user sees is a fork of it with the user's pending actions applied on top. A user action is worked out on what the user sees, shown at once, and queued; input never waits for the server. The queue is sent one action at a time, in order, each built on the server's log as the client has followed it, so an action whose base did not change is sent as it was shown. When entries arrive from others, or the server confirms an action, the view is the followed state with the remaining pending actions worked out again on top, in order. Working an action out again gives it the same new ids it had (the session's source of ids replays them), so a part placed and selected keeps its id when it is confirmed. Pending actions are listed greyed in the steps panel, marked "· sending", until confirmed; the 3D view draws them as done.
  - **A refused action is dropped, and the later ones are worked out again.** When the server finally refuses a pending action (the core rejects it, or it was stale twice), or it no longer works out on the state others left, it is dropped and the status says which and why; each later pending action is worked out again and kept if it still fits, otherwise dropped the same way.
  - **Undo and redo wait their turn.** They are queued behind the user's pending actions and are not shown until the server confirms them, since they act on the newest action on the model, whoever made it, which may not be the one the user sees last.
  - **Later, without a connection** (the owner, 13 Dec 2026): actions not yet sent are to be shown as queued, and only those sent and waiting for an answer as pending. For now both show as "· sending". See the open question on clients that keep planning offline.

### Web app

A React app with react-three-fiber for 3D and the core running in the browser for previews and optimistic updates.

#### First web view (10 Dec 2026)

`packages/web` is a one-page builder for the demo shelf that runs the core in the browser, with no server and no saving. It comes before the rest of phase 2 to show that a view can be added without changing the core. It is run with `pnpm --filter @space-model/web dev`. Decisions, made on the day with the owner away and to be reviewed:

- **3D, not isometric.** The spec already names react-three-fiber, and orbit, zoom and picking come with three.js, so 3D cost no more than an isometric drawing would have. Parts are drawn as boxes from their type's envelope, which is the bounding-box representation (R15). Parts smaller than 2 cm also get a marker sphere so that pins can be seen; that is presentation only.
- **Starting scene.** The page starts with an empty scene (decided with the owner 14 Dec 2026): the catalogs are installed and nothing is placed, so the first step, "Set the scene", only installs catalogs. Bookcases, sets and furniture are placed from the palette, and while the scene is empty the status line says so (`openingHint`), since no part has anywhere to attach yet. A new shared model starts the same way; one that already exists keeps what it has. Before that, the page started with a bookcase placed from the `bookcase@2` template at the origin (the `unit` group, labelled "Bookcase 1", and its two side panels 0.6 m apart, as in the CLI example), and before the template with the first five commands of the CLI example, the same parts in a plain group. Tests still start from that bookcase (`bookcaseSeed` in the web view).
- **Where the rules for gestures live.** Since 10 Dec 2026, how a gesture becomes commands (the next four points, supporting parts and delete) lives in `@space-model/authoring`, not in the view; see "Authoring layer". The view keeps drawing, the lit and orange spots and the hover preview.
- **A gesture is a few commands.** Attaching a part sends `CreateEntity`, then `Connect` from one of the new part's connectors to the clicked connector, then, when the clicked part is in an assembly, `AddToGroup` to that assembly (see "Attaching in an assembly"; before the bookcase template, always to `unit`). The view then offers each of the new part's open connectors to every open connector of other parts and keeps the mates the core accepts. A mate is accepted only where two frames already coincide, so this closes loops (the shelf lands on all four pins, or a new pin connects to a shelf seat waiting for it) and never moves anything. It is how the view snaps. Lattice connectors are not tried here, so a pin hung from a shelf seat would not find its hole.
- **Which connector attaches.** A new part attaches with a connector it needs (`required`), or with any connector if it needs none, and never with a lattice connector, since it could not say which point. When several fit, the view tries each from the current state and keeps the attempt with the most mates. This is a view choice of gesture, not a model rule.
- **Lit connectors are a hint; the core decides.** When a part is picked, open connectors on placed parts light up if the catalog lists their kind as compatible. Hovering one runs the whole gesture through the pipeline and draws the result as a ghost, or shows the core's violation. Clicking commits the same commands. The hint reads `matesWith` and the `mates` component itself, and the view repeats the lattice formula to draw connectors, because the core does not export either yet (see open questions).
- **Orange spots complete something.** Among the lit spots, the view marks those where attaching would also complete something already there: besides the clicked connector, the new part or its supporting parts mate with a waiting connector of a part already there, one not on a lattice, such as the hole under a shelf seat that is waiting for a pin. (Until supporting parts came, this was "more than one connection"; a shelf in any hole now makes four, with its own pins. The new rule was accepted by the owner on 10 Dec 2026.) It finds them by running the gesture through the pipeline for each candidate. Plain connectors and lattice points are counted apart; with more than 24 of a sort it tries only those within 5 cm of a waiting connector, to stay fast: an open connector on another part that the new part or its supporting parts could mate with and that is not itself a spot, such as a shelf seat for a pin. That distance only picks candidates and never decides; a shelf among many loose pins therefore gets no marks. Spots are drawn on top of the parts, so holes behind a shelf or on the far panel can be seen and picked without orbiting. A part that offers spots itself, such as the near panel, stops the pointer, so a click on it never reaches a hole on the panel behind. A press and release more than 4 pixels apart is an orbit, not a click. ⌘⇧Z does nothing, since there is no redo.
- **Undo is replay.** (Replaced 11 Dec 2026 by the core's undo and redo, one action at a time; ⌘⇧Z or Ctrl+Shift+Z redoes. The steps panel lists the log's actions.) The view keeps the gestures it sent. Undo drops the last one and rebuilds an editor from the catalog, the seed and the remaining gestures, through the pipeline. One undo takes back one gesture, however many commands it sent. Replay re-runs behaviours, which the spec otherwise avoids by replaying changes; here the commands were accepted moments ago by the same code, so the result is the same. A replay that is rejected throws, as that would be a bug.
- **Ids** are the type id without its version and the lowest free number, such as `shelf-2`. After an undo the number is used again. This is good enough for one browser and no server (see the open question on ids). On a shared model, ids are ULIDs and parts have labels (see "Shared model").
- **Shared model** (added 11 Dec 2026, "Two browsers edit one model" card). Opened as `?model=<name>`; without it the view is the local demo, as before. The view reads the model's log from the server, or, if there is none, starts it by sending the demo's scene as its first action, and then follows the server's events. Each user action (an attach, a delete, an arrow key press, a drop) is sent as one labelled action, built on the log the view has; the view changes when the server accepts it, and further input waits meanwhile. A held arrow key is a press at a time on a shared model, each one action. Each browser tab is its own actor, `web-` and four characters, kept for the tab's life; the steps panel shows who made each action. In development, Vite passes `/api` to the server.
- **Any shared model opens** (fixed 13 Dec 2026, "Web view opens a model the CLI created" card). The view assumes nothing of what a shared model holds: one the CLI made with `sm new --server` starts with catalogs alone, no bookcase. The incomplete list covers the whole model rather than the demo's unit, and new shelf parts join the unit only where there is one. In such a model sets and furniture are placed on the floor as usual, while the shelf parts have nowhere to attach, since none of them is placed on the floor.
- **Scope** is the four points asked for: view, palette with lit connectors and snapping, bill of materials and incomplete list, undo. There is no saving or text view; moving was added on 11 Dec 2026 (see "Move" below).
- **Delete** (added 10 Dec 2026). With no part picked in the palette, clicking a part selects it (outlined in blue), and Backspace or Delete sends one `DeleteEntity`, which is one undoable step. Clicking empty space or Esc lets go; a drag that orbits does not. A part that is not placed is not drawn, so the entries in the incomplete list are buttons that select their part, which can then be deleted too. Selection is not offered while a palette part is picked, so a slightly missed hole never selects a panel.
- **Framing the camera** (decided with the owner 13 Dec 2026, "Frame the camera on the model" card). When the page opens, the camera frames everything in the model from a raised front-quarter angle (the angle the demo always had), aimed at the middle of the parts' boxes and far enough back that they all fit; an empty model frames a patch of floor around the origin. After that the camera moves only when the user orbits, zooms or asks: F, or a button over the 3D view, frames the selection (a part, or a set or unit with everything under it), or everything in the model as it is then when nothing is selected; the button reads "Fit selection" while something is selected and "Fit view" otherwise (the owner first had the button frame everything, then chose this, 13 Dec 2026). Both keep the angle the user has orbited to and only re-aim and re-zoom. The camera never moves by itself while the user works or when others edit. The floor grid fades further out the further back the camera frames.
- **Move** (added 11 Dec 2026; the owner chose the keys, the double-click and the steps). With a part selected, ↑ and ↓ move it one hole row: the row pitch of the lattice its supporting parts sit in, so a shelf goes 32 mm at a time. Each press is the authoring move action (see "Assemblies"), so the pins follow into the holes where the shelf lands, or nothing changes and the status says why (another shelf in the way, or no holes at the end of the panel). Only a part with supporting parts on a lattice moves with the keys: not a side panel, and not a pin on its own, which would be pulled from under its shelf. Double-clicking a part selects the assembly it belongs to, its nearest ancestor that is a group, outlined with everything under it; double-clicking again reaches the next assembly up. The arrow keys move a selected assembly 10 cm along the floor (Shift: 1 cm), on the floor axis nearest to where the view faces, so → moves it right on screen, whatever way the assembly's parent is turned. Each press is one undoable step, and so is a held key: the hold is one move from where it began. Deleting a whole unit is not offered. Dragging came on 11 Dec 2026; see "Drag" below.
- **Drag** (added 11 Dec 2026 on the "Phase 3 exit: validate while dragging" card, ahead of the server; the owner chose how a drag starts and what it snaps to). Pressing on the selection (a part, or an assembly with everything under it) and moving the pointer more than 4 pixels drags it; pressing anywhere else still orbits, and the orbit controls are off while a drag lasts. A drag moves the same things the arrow keys do: a shelf up and down on a vertical plane facing the viewer, snapped to whole hole rows and stopping at the last row its pins can reach, so a shelf dragged past the top or bottom of the panels stays at the end rather than showing in the air (changed with the owner after trying it, 11 Dec 2026), and an assembly along the floor through the point pressed, snapped to 1 cm. A side panel or a lone pin does not drag. Each new snapped offset is tried with the authoring move from where the drag began, on a fork, so moves of the pointer within one step try nothing new. While dragging, the moving parts are drawn faded where they are and as a ghost where they would go: blue where the core accepts the move, red with the core's violation in the status where it does not (such as another shelf in the way). Dropping commits the last accepted result as one undoable step; dropping on a red place, or within half a step of the start, changes nothing. Esc cancels a drag, and no other key acts during one. Only the drop sends commands, so with a server the drop is one batch and nothing is sent while dragging.
- **Supporting parts come with the part** (decided and built 10 Dec 2026). Adding a shelf adds the shelf with its four pins in one gesture, because a shelf is what the user means and the pins are a technicality. The pins are still separate parts in the model, as assembly instructions and the bill of materials need them. It is an action of the authoring layer, not a behaviour or a core command, and it names no domain: the rule comes from the catalog. When a part is attached, each of its required connectors still open gets a new part of the one type with a connector that can mate with it (a shelf's `seat` is met by the `ledge` of `shelf-pin@1`). The new supporting part is placed from the part it supports, and its own required connectors must then mate with parts already there, lattice connectors included (a pin's `peg` finds the hole under it); supporting parts never bring parts of their own, and a part is never the support of a part of its own type, even where its connectors would fit (a stacking block does not bring a block to stand on). One new part is made per open required connector. With a part picked, the view lights the connectors its supporting parts could attach to, so a shelf lights holes; clicking one puts a supporting part there and builds the rest from it, keeping the attempt with the most mates as for any attach. The gesture is all or nothing: if more than one type could fill a connector (`support-ambiguous`), or any supporting part finds nothing to mate with (`support-not-held`, or the core's violation when something was there but did not fit), nothing is added. A part attached to a supporting part already there, such as a shelf put on one pin, gets the rest it needs in the same way. A supporting part is tried against open connectors within 1 mm of its own, nearest first. Which parts support a part is derived from mates, and nothing new is stored. Deleting a part deletes its supporting parts in the same gesture, one `DeleteEntity` each and one undo step, except a supporting part that also holds a required connector of another part, which stays for that part (decided by the owner 10 Dec 2026; it cannot happen in the demo catalog, where a pin's one ledge holds one shelf); `DeleteEntity` itself is unchanged. Supporting parts stay in the palette and can be selected and deleted on their own. Moving a part with its supporting parts following waits for `Disconnect` and `MoveEntity`. Revised 11 Dec 2026 (see "Assemblies"): the pins become children of the shelf, so they move with it, and are re-mated to the holes at the new place.

#### Palette sections (14 Dec 2026)

Decided with the owner 14 Dec 2026, as the palette grew long:

- **One section for each domain, opened and closed by its heading.** Rooms (drawing rooms, which the architecture module brings rather than a catalog) comes first, then one section for each catalog on offer, in the order they are offered: Storage, Dining, Living and Kitchen in the demo. Within a section, Parts, Sets and Furniture keep sub-headings, shown only where the section has more than one of them. A section with nothing to list is left out. "Follow the set again" shows in the section of the chosen article.
- **A section is headed by its catalog's `label`.** A catalog has an optional `label` beside its `name`, a name for people such as "Storage" (the `demo-shelf` catalog), kept on what `missingFrom` installs; a catalog without one is headed by its name.
- **Which catalog an item is under** is found from the catalogs on offer, since a model keeps its types and templates without the catalog they came from: by its id, else by its name without the version, so `bookcase@1` in an older shared model goes under Storage. What no catalog on offer has goes under a last section, Other (`paletteSections` in the web view).
- **Every section starts open, and the page remembers what is closed** in the browser's local storage, between visits and across models. Storage that cannot be read or written leaves every section open.

#### Drawing rooms (14 Dec 2026)

Decided with the owner on the "Draw rooms in the web view" work, 14 Dec 2026: the web view draws the rooms of a model; adding walls by clicking comes later.

- **What to draw is the domain's.** `spaceView(model, space, reach)` in the architecture package gives, in the space's frame, each wall's stretch along each floor it is joined to (from left to right as you face it from inside, with which ends are cut rather than ended by a corner, its normal and the way up its plane) and each floor's outline, counter-clockwise seen from above, open where it is cut. A wall's stretch runs between its corners: each corner keeps the wall on one side of it (past it for a convex corner, the other way for a concave one), so an L-shaped room's inside corner works. A floor's outline chains the stretches end to start; an open run is closed by stepping in from its open ends. Pure and tested in the package; the web view reaches it through `products/modules`.
- **Walls are drawn 2.4 m high** (decided with the owner): a drawing height only, never stored, until a ceiling bounds them. A leaning wall rises along its own plane to that height.
- **Open ends fade out** (decided with the owner): where the model runs on without end, walls are cut 2 m past the last known corner, or 3 m each way with none. They stay solid until the last metre before the cut and fade to nothing over it (the owner, after review). An open room's floor reaches as far, drawn see-through at 60% (confirmed by the owner); a closed room's floor is its outline, solid. An open run of walls is closed by stepping in from its open ends as far as the walls reach; where those steps would make the outline cross or touch itself, as in a narrow U, it is closed straight across between the open ends instead. A floor with walls all round is drawn from those closed outlines only: other walls on it, such as a partition joined to no other wall, are drawn as walls but add no floor of their own over the room's (fixed after a review, 14 Dec 2026; before, such a floor was drawn twice, solid and see-through).
- **Floors cover the ground grid** (fixed 14 Dec 2026, after the owner saw a floor flicker): the grid lies a hair under the floor and writes no depth, and floors are drawn after it, so they cover it instead of fighting it in the depth buffer.
- **Inner faces only** (decided with the owner): walls are drawn only from inside the room, so walls between the camera and the room vanish, as in a dollhouse view; floors only from above.
- **Clicking a wall or a floor picks its plane** (the owner, after review): it is drawn tinted and the status line tells it, a wall with its length (or that it runs on without end) and a floor with its room and whether that is closed. Esc or clicking a part or empty space lets go, and so does picking a part or a set to place, or the plane leaving the model, which the status line then says; Esc says it let go of the wall or floor. While a plane stays picked, its status line follows the model, so a wall joined from elsewhere shows its new length, unless something else has been said since (fixed after a review, 14 Dec 2026). A picked wall is moved and deleted as in "Adding and moving walls in the view"; floors are not moved or deleted from the view. Only drawn faces take the pointer, so walls hidden from the camera never block a click; while a part or a set is being placed, rooms take no pointer events, so the floor under them takes the click and placing inside a room works as before.
- **Framing** takes in the rooms with the parts when nothing is selected; framing a selection frames only it (confirmed by the owner).
- **Known gap:** placing furniture uses a floor at world height 0, so furniture placed in a space whose origin is higher or lower lands at 0, not on that space's floor. Placing into a room's floor comes with authoring rooms in the view.
- **Not in this slice:** adding or moving walls in the view, ceilings, openings, measurements shown in the view, and rooms in the local demo (rooms come from a shared model, built with the CLI).

#### Adding and moving walls in the view (14 Dec 2026)

Decided with the owner on the "Add and move walls in the view" work, 14 Dec 2026:

- **Drawing a room corner by corner.** A "Draw room" button starts drawing. The first click on the floor makes a new space there, with its floor. Each further click ends one wall and starts the next; walls face to the left of the drawing direction seen from above, so a room drawn counter-clockwise faces its walls inwards. Each corner is convex or concave from which way the line turned. Clicking the first corner closes the room.
- **A room never has to be closed** (the owner's addition): Enter or Esc stops drawing and leaves it open, running on without end where nothing ends it, and it stays a valid room open, also once it is later connected to another space.
- **Moving a wall.** A picked wall moves only along the way it faces, keeping its edges, so its corners move and the walls it meets stretch; what is mated to its junction moves with it. Drag it on the floor, or press ↑/↓, 10 cm a press, Shift 1 cm. Each drag or press is one undo step. Delete removes the wall with its edges.
- **Measurements in the status line:** while drawing, how long the wall to the pointer would be; while moving, how far the wall has moved and the room's width across it, where a wall faces it. No labels in the 3D view yet.

Chosen while building, confirmed by the owner on 14 Dec 2026:

- New rooms are named `room-1`, `room-2`, … and their walls `<room>-w1`, `<room>-w2`, …, each the first number not taken. A label can be added later.
- A click within 20 cm of the first corner, once two walls exist, closes the room.
- ↑ moves a wall along its facing, into the room; ↓ moves it back out. A drag snaps to 1 cm, as a part's drag along the floor does.
- A click that would run straight on from the wall it meets, or back along it, is refused with a message, as two parallel walls never meet. A click under 1 cm from the last corner is refused as too short.
- Stopping after the first click leaves the space with only its floor; undo removes it.
- Picking a part or a set to place stops drawing. Delete on a picked floor is refused: a floor goes with its room.
- In the architecture package: `addWall` takes `closes` (and `closingCorner`), a second wall it meets at its other end, joined in the same step, so closing a room is one undo step. A new action `moveWall` moves a wall a distance along its facing by setting its plane's offset. `facingOf` and `cornerOf` turn the points clicked into a wall's facing and a corner.

Not in this slice: labels in the 3D view, adding a single wall to an existing room, moving a corner, connecting rooms, ceilings and openings. Placing furniture still uses a floor at world height 0 (see "Drawing rooms").

#### Square corners when drawing rooms (14 Dec 2026)

Decided with the owner on the "Square corners when drawing rooms" card, 14 Dec 2026:

- **Square by default.** While drawing a room, each wall turns 90° from the one before, left or right: the click is taken along that square direction, ending where the pointer is along it. Holding Option or Shift draws the wall at any angle, as before. A wall drawn at an angle is followed by walls square to it.
- **The first wall** runs along x or z of the space, whichever is nearer the pointer, unless Option or Shift is held.
- **Closing square.** Once two walls are drawn, a corner within 20 cm of being in line with the first corner snaps into line, so the wall that closes the room is square too. A click closes the room when either the click or the square wall's end is within 20 cm of the first corner, so a square wall never stops just short of it. If the last wall already runs straight at the first corner, closing adds no wall: the last wall is joined to the first one there.
- **Option or Shift** is read from the pointer's own events (move and click) and, while drawing, from the keys, so the preview follows a key pressed without moving the pointer.
- The preview, the length in the status line and the click all show and add the same wall, closing or not. `drawStep` in the architecture package's drawing helpers decides what a click does (the wall's end, whether it closes, whether it joins the last wall), using `squareEnd` for where a square wall ends; the web view applies it.

Not in this slice: continuing a drawing after stopping (the card "Continue drawing a room after stopping"), angles other than 90°.

### Native clients

Client SDKs for Swift and Kotlin are generated from the OpenAPI spec. Native 3D views can load the glTF projection. For live previews during manipulation they either ask the server or, later, embed the core through a JavaScript runtime.

## Authentication, ownership and sharing

These come later, but three things are built in from the first version:

- Every model has an `owner_id` from the first migration.
- Every request and command passes through one `authorize(principal, action, resource)` function, returning true until real rules exist.
- Login is delegated to an external OIDC provider such as Keycloak, Zitadel or Auth0; no home-grown password handling.

Sharing is a set of access entries: principal, role, model. A principal is a user or a group. Initial roles are viewer, editor and admin; a group's role is configurable per model. If permissions grow richer, such as inherited access through folders or rights per storey, a relationship-based authorisation service such as OpenFGA or SpiceDB replaces the simple table.

When several users view a shared model, the server orders commands and broadcasts them to open viewers. Simultaneous co-editing with CRDTs is out of scope until there is a real need. The ordering and the broadcast are built, without login (see "Model server").

## Applications

An application is a scoped lens on a model: it decides what a user sees, what they can change and at what level of detail. A storage planner works inside a storage solution part by part; a room planner sees the same solution as one solid object, a solitaire, and can only place it. Each application stays simple because it shows only what its task needs.

### What an application defines

- Domains it edits fully, domains it sees as read-only context, and domains it does not see.
- Encapsulation: which composite instances appear opaque, collapsed to a single entity.
- The commands and tools it offers, such as move, rotate, delete or swap variant for a solitaire.
- Default projections and how violations are explained to its users.

| Application | Storage solution | Rooms and walls |
| --- | --- | --- |
| Storage planner | Full: parts, connectors, rules | Read-only context to mount against |
| Room planner | Solitaire: place, rotate, delete, swap variant | Full |

### Composite types describe their own interface

A composite type declares a public interface that any application can discover at runtime. The knowledge of what can be changed sits with the type; an application only knows how to present an interface, never what a storage solution is.

| Element | Example | What the type declares |
| --- | --- | --- |
| Parameters | Door colour, handle style, width variant | Name, value type, allowed values, default, label, group |
| Read-only properties | Width, height, part count | How each value is derived from the internals |
| Operations | Swap variant, open doors | Inputs and their own validation |
| Connectors | Mounts to wall | Frame, kind, compatibility |
| Envelope | Footprint, bounding volume | Shape used when the object is opaque |

Changing the door colour from a room planner works like this:

1. The room planner calls `describe(entity, application)` and gets the interface with current values and the options allowed right now. Options can depend on state, for example the colours offered for this door model.
2. It renders a generic property inspector from that description.
3. The user picks white, and the planner sends `SetParameter(solution, "doorColour", "white")`.
4. A binding on the type turns this into internal commands, such as setting the finish on every door part. Internal behaviours validate them as usual.

Each interface element carries audience tags, such as furnishing or assembly. An application chooses which tags it shows; it can hide elements but never add them. Interfaces are versioned with their type so saved models and applications keep working, and labels can be localised.

### Same pipeline, same rules

The application is one more input to the existing check: `authorize(principal, application, action, resource)`. Effective rights are the user's role on the model intersected with the application's scope. Collapsing a solution hides its internals but never disables its behaviours. If a room planner moves a solitaire so its rail no longer meets a wall, the internal rule still fires, and the room planner gets a plain message such as "needs a wall behind it".

Later, third-party applications can be registered as OAuth clients whose scopes express the same thing.

## Technology stack

TypeScript end to end, because the core and its behaviours must run in the browser during drags and on the server for validation. A Ruby core was considered and would have meant writing every behaviour twice.

| Area | Choice |
| --- | --- |
| Language | TypeScript, strict mode |
| Repository | pnpm workspaces monorepo |
| Server | Hono (decided 11 Dec 2026) |
| Storage | Postgres: model documents as JSONB, command log as a table |
| Web | React, three.js via react-three-fiber |
| CLI | Node-based, packaged from the monorepo |
| API contract | OpenAPI, SDKs generated for native clients |
| 3D exchange | glTF |
| Identity | External OIDC provider |

**Postgres rather than a document database** (confirmed by the owner 14 Dec 2026, after weighing MongoDB). Commands, resolved changes and snapshots are JSON, which a document store would hold as they are, and Postgres keeps them as JSONB for the same reason. A model is still not one document: it is an append-only log (see "Persistence"), and as a single growing document it would meet MongoDB's 16 MB limit and make every write contend for it, so it would become a collection keyed by model and sequence either way. What decides it is everything around the log:

- Appending a batch and advancing `models.current_sequence` is one transaction, and the primary key on model and sequence makes a write built on an old sequence fail instead of overwriting. MongoDB can do the same with a unique index and multi-document transactions, but only on a replica set, in development too.
- Model references, tags, owners and sharing are relations; questions such as what references a model, or what a user may see, are joins.
- With more than one server instance, `LISTEN/NOTIFY` can carry the broadcast of accepted actions between them without another service (MongoDB's change streams also need a replica set).
- One managed database, widely and cheaply hosted, covers models, users and sharing.

The server reaches storage only through its `LogStore` interface (files today), so the choice binds only the store that implements it and can be revisited there.

Repository layout:

```
space-model/
  packages/
    core/        # entities, components, commands, behaviours, projections
    storage/     # assembly domain: parts, connectors, catalogs
    dining/      # furniture domain: dining table and chairs, with glTF assets
    kitchen/     # furniture domain: base kitchen sections in runs along walls, with glTF assets
    architecture/ # spaces, planes, junctions, walls, openings
    server/
    authoring/   # actions turned into commands; shared by clients, domain-free
    web/         # browser view; first version builds the demo shelf
    cli/
  openapi.yaml
```

## Roadmap

Build in vertical slices; each phase ends with something usable and a clear exit criterion.

1. **Core and storage slice.** Entities, components, the three hierarchies, types, connectors and mates, the command pipeline with log, a behaviour registry with snap-to-grid, connector compatibility and no-overlap, the text and bill-of-materials projections, a small shelving catalog, and a CLI working on local files. Exit: a shelving unit is assembled, validated and described in text from the CLI, with tests.
2. **Server and 3D viewer.** Postgres storage, the HTTP API with its OpenAPI spec, CLI actions against a model stored on the server, a read-only 3D viewer. Exit: the same unit is viewed in 3D in the browser.
3. **Direct manipulation.** Picking, drag previews, optimistic commands with server confirmation, groups and composite types. Exit: a user drags a shelf to a new position and invalid placements show before drop.
4. **Architecture domain.** Spaces of planes that may stay open, walls and junctions, linear connectors, openings, connecting rooms, the 2D plan projection, placing storage against a wall. Exit: a user models one room from a corner, closes it, connects a second room and mounts a rail on a wall.
5. **Users and sharing.** OIDC login, ownership, access entries, groups and roles, broadcast of commands to open viewers. Exit: two users in a group view and edit a shared model with different rights.
6. **Native clients.** Generated SDKs and a first native viewer using glTF.

Phase 1 is built: the core, the storage domain with a demo catalog, and a CLI on local files, with tests and the end-to-end shelving story (`pnpm test:story`). The next step is phase 2. Ahead of it, a first web view builds the demo shelf in 3D in the browser, with the core running locally and no server (see "First web view"). Its drag (11 Dec 2026) meets phase 3's exit locally: a shelf is dragged to a new position and invalid placements show before the drop. Server confirmation of optimistic commands is still phase 3. A first slice of phase 2 and of phase 5's broadcast is built (11 Dec 2026): a server keeps each model's log, two browsers edit one model and see each other's actions, and undo is the core's (see "Model server"). The CLI works on models on the server too (see "CLI against the server"). There is no login yet.

## Open questions

- [ ] Will users mainly model existing spaces they measure, or design new ones? This decides how central tolerances and dimension sources are.
- [ ] How much construction detail is needed: single-thickness walls, or material layers, quantities and energy data?
- [ ] Which real modular storage system should the first catalog describe?
- [ ] If a declarative mode comes, what is its model file format (YAML or JSON with a schema, one file per model or per entity type, generic or domain vocabulary)? Deferred on 2 Dec 2026: the CLI is imperative first, and phase 1 stores a JSON file of commands, one per model.
- [ ] When an edit splits or merges spaces, which space keeps its identity?
- [x] What happens when an anchored part is moved after mates to other anchored parts exist, such as dragging one side panel of a unit that already has shelves? Answered 11 Dec 2026 (see "Assemblies"): the parts of a unit are children of the unit, so the unit is moved as a whole; moving one part on its own is a strict `MoveEntity`, rejected while it would break mates, or the authoring move, which disconnects them. Mate freedoms (sliding mates) are still phase 3.
- [x] When the user drags in the 3D view, which level moves: the part under the pointer, or the outermost assembly it is in? Design tools commonly select the outermost group on a click and enter it on a double-click. Answered 11 Dec 2026 with the owner: a drag moves the selection, and only when pressed on it. A click selects a part, a double-click its assembly (see "Move" and "Drag" under "First web view"), so the user says which level before dragging.
- [ ] Should native clients embed the core for offline editing, or always rely on the server?
- [x] Fastify or Hono for the server? Decided 11 Dec 2026 with the owner: Hono. It is small, built on the web-standard `Request` and `Response`, so it runs on Node and elsewhere, its routes are typed through to a TypeScript client, OpenAPI can come from the route definitions (`@hono/zod-openapi`), and it supports server-sent events and WebSockets for broadcasting to viewers.
- [ ] When does the model need full 3D rotation instead of yaw? Partly answered 13 Dec 2026 with the owner (see "Gravity is special"): not for walls that lean, since everything the core places stands upright and things in a tilted surface take the surface's own coordinates. It is needed when a catalog part must sit tilted and take part in mates or no-overlap, such as a solar panel on a roof.
- [x] How are entity ids generated, and by whom? Today whoever writes a command chooses the id. The core cannot generate ids, because it must be deterministic, so clients must; candidates are unique sortable ids (ULID, UUID v7) with labels for people. Needed before the CLI and the browser both create entities in one model. Decided 11 Dec 2026 with the owner: each client makes ULIDs for the entities it creates, so two clients never pick the same id and no round trip to a server is needed before a preview. People see an entity's `label` (such as "Shelf 2"), not its id. Since authoring actions are pure (no clocks or randomness), the client gives the authoring session its source of new ids, and tests give one that counts; the core still takes whatever id a command names. The demo's readable ids (`shelf-2`) change to ULIDs with labels when the web view starts writing to a server.
- [x] How do domains add their own component types? `Components` is a fixed list in `api.ts`, so a domain component such as wall thickness or door colour needs a change to the core. Decided 13 Dec 2026 with the owner: a domain hands the core a module with its namespaced components, behaviours, derived connectors and placement, and `SetDomainComponent` writes them (see "Domains register their own components and behaviours").
- [ ] Should domain module code be loaded at run time, as catalogs are, rather than bundled when clients and the server are built? It would let a range's team ship code apart from the platform, as the micro-frontend direction suggests, but needs signing, sandboxing and deterministic results across versions. Raised 13 Dec 2026; bundled for now.
- [ ] Should mates and group members be stored as relations in the model instead of as components? Mates are written on both entities and must stay in agreement; members are stored on the group only.
- [ ] Should a group be allowed to contain itself indirectly (A contains B, B contains A)? Today it is allowed; only direct self-membership is rejected.
- [x] Should the core let a client ask "would this command be accepted?" without applying it? Decided 11 Dec 2026 with the owner: `editor.fork()` makes a new editor from the current model and log, with the same actor and behaviours, and the two go their own ways. Trying a command means dispatching it to a fork. It is cheap because models are replaced, never mutated. The authoring actions (attach and its attempts, delete, move, add to assembly) now start from a fork of the session's editor instead of replaying the log; replay made the web view sluggish (attach, run for every hover preview, took 241 ms with six shelves and 31 ms with forks). Undo still replays once; keeping the model after each step can follow if it gets slow. Lighting only connectors where a part truly fits would now be affordable, but is not done.
- [ ] How does a drag take a part to another place it fits, such as a shelf from one section of a larger unit to the next? Raised by the owner on 11 Dec 2026. Today a dragged shelf only moves along the rows of the lattice its pins are in, by that lattice's pitch and within its rows, read from the catalog (a test drags on a 10 cm lattice). Moving between sections means finding the connectors a part could land on anywhere in the assembly as the pointer moves, perhaps as attach does with its lit spots, and choosing among them, and it may change the parent in the assembly. Close to the question of exporting connector positions and open connectors from the core.
- [ ] How are kitchen sections held in place by a water point or an outlet? Raised by the owner 14 Dec 2026: later, water points and possibly outlets will fix some sections, such as the sink cabinet, so that they do not easily move when a row makes room or is reordered, and the side that yields would follow from that rather than from the default (those after the inserted part). It must be possible to override, since moving the water point may give the best solution.
- [ ] Should the core export where a connector is in the world (`connectorWorldFrame(model, ref)`) and which connectors are open? The web view repeats the lattice formula and reads `mates` itself to draw and light connectors. Both are small, but they are model knowledge living in a view.
- [ ] Which way is the front of a part? Partly answered 11 Dec 2026 with the owner: the convention is y up, front facing +z and the origin at the bottom centre (see "Units and precision"). Still open: the demo shelf does not follow it. In the demo shelf, lattice columns go back (+z) from the front, so a viewer standing in front looks along +z and sees +x on their left. `panel-left` (x = 0) therefore appears on the right. Under the convention the demo shelf's front should face +z, so either its names or its geometry should change.
- [x] Should undo be a core command (such as `Undo` or `Revert { toSeq }`) recorded in the log, rather than each client replaying its own history? The web view replays; a server with a shared log will need one answer for all clients. Decided 11 Dec 2026 with the owner: the core handles undo and redo, and clients stop replaying their own history. What is undone or redone is one action of the user (a whole drag, a shelf with its pins), never single commands.
- [x] Should the command log record the action a user took (such as "attach shelf with its pins") as well as the commands it became? Decided 11 Dec 2026 with the owner: yes. The log is divided into actions. A client sends the commands of one action together, as one batch accepted or rejected as a whole, with a label it provides (such as "Move shelf-1"), and the core keeps the batch as one action in the log. Undo and redo work on these actions, and assembly instructions can use them too.
- [ ] How does undo work on a log that several users write? Partly answered 11 Dec 2026 with the owner, for the first shared model: undo takes back the last action on the model, whoever made it, by appending entries that restore the state, and redo is no longer offered after any new action (see "Undo and redo are actions in the log"). Since undo goes back from the latest action, nothing later depends on what it takes back. Still open: undo within a scope. The owner finds undo by model or group more useful than undo by user (raised 11 Dec 2026): in a room with a big wardrobe, the wardrobe's changes can be undone although the bed was moved around since. Where the wardrobe is its own model placed in the room by reference (see "Models referencing models"), this follows already, since each model has its own log. Within one model it needs selective undo, like `git revert` of an older commit: take back the newest action inside a scope (a group or assembly and everything under it), skipping later actions outside it. Points to decide:
  - Which actions are in a scope: those whose changes are all inside the subtree. An action that touched inside and outside, such as attaching the wardrobe to a wall, could be refused or undone as a whole.
  - Later actions outside the scope that depend on the one undone, such as a bed pushed against the wardrobe's new place: the undo is checked by the core like any action, and refused with the violation if the result would be invalid (overlap, broken mates), so undo never leaves the model invalid.
  - The undo itself: today's undo restores every entity changed since the action began, which is right only for the latest action. Selective undo restores only what the one action changed, then checks the result.
  - How the user chooses the scope: for example ⌘Z within the selected assembly and the whole model with nothing selected, or a history list per assembly. Undo that depends on the selection can surprise.
  - Undo by user is the same mechanism with another filter (the newest action by this user), so choosing scopes does not rule it out.
- [ ] How do changes to a referenced model reach those looking at a model that references it? Raised by the owner 11 Dec 2026: a room places a wardrobe that is its own model (see "Models referencing models"), and a change to the wardrobe must show to anyone viewing the room. A pinned reference never changes; moving it to a newer version is an action in the room's own log, so it reaches viewers already. A reference that follows the latest needs the viewer to follow the referenced model's log too. Points to decide:
  - Transport: one event stream per model meets the browser's limit of about six open connections per site over HTTP/1.1, so a viewer probably needs one stream carrying the logs of several models, or HTTP/2.
  - Validity: a change to the wardrobe can make the room invalid (a wider wardrobe now overlaps the bed) without the room's log changing. The wardrobe's edit cannot be refused on the room's account, since its editor may not see the room, so it would show in the room as something to fix, like the incomplete status. The room's history does not record when the wardrobe changed under it.
  - Stability: "Log the effect, not only the intent" keeps saved designs from shifting, but a reference that follows the latest shifts by intent. This suggests pinned as the default and following the latest as a choice.
  - Access: a viewer of the room may have no rights to the referenced model, but needs at least its placed instance (its shape and bill of materials).
- [ ] What does a model see of a model placed in it? Raised by the owner 11 Dec 2026: a bedroom that places a wardrobe model sees a simplified wardrobe with its basic properties, made from the wardrobe model when needed, not declared in a catalog. This revises "Composite types describe their own interface", where a type declares its interface, so that section stands until this is decided. It also narrows the two questions above: only changes to the simplified wardrobe need to reach the room's viewers (moving a shelf inside changes nothing the room sees), and the room's viewers see the simplified wardrobe, not its internals. Direction from the owner, the same day:
  - Content: derived as automatically as possible, such as the envelope, the bill of materials and the connectors on the outside that nothing inside uses (a wall mount, not the shelf holes). A person can override what is derived but is not asked to decide it.
  - Operations: discoverable by the editor of the referencing model, like a micro-frontend: the placed model brings its interface, and the room's editor presents it without knowing what a wardrobe is.
  - Parameters write back: changing the door colour from the room is an action in the wardrobe model's log, under its rules and access.
  - Identity: the room's log names the derived type by the referenced model and its version, as it is in no catalog.
  - Who makes it: could be the server, with the same core. It depends on what the placed model offers: opening the wardrobe's doors as an animation needs code in the editor, unless the motion is described by parameters (a hinge axis and angle range).
  - Representation: served by the server, either one aggregated model or separate parts, depending on what the placed model's micro app offers (animated doors need the doors as parts).
  - Code belongs to the range, not the catalog (clarified by the owner the same day). Catalogs stay data. The team responsible for a range such as PAX builds its deliverables on the core and the authoring layer: the catalog; full editors for the web and for native apps, which may work differently on a small screen; and a micro-frontend that other planners embed, ideally on every platform. Only that team ever needs to know the PAX catalog.
  - A planner without the range's micro-frontend, or on a platform it does not support, still shows the simplified model with the generic interface, so the micro-frontend adds to what works without it.
  - The host and the micro-frontend meet through a platform-neutral agreement: the host gives the placed instance and a way to send actions; the micro-frontend changes the placed model only through them, and the host never knows what the range is. On the web it could be a web component; native apps could run it with the core through a JavaScript runtime (see "Native clients").
  - A catalog authoring tool makes catalogs for different ranges authored in the same way, and checks them against shared connector kinds and conventions, so that parts from different teams' catalogs can connect (a wardrobe's wall mount meeting a room's wall). Direction from the owner (11 Dec 2026): catalogs are kept in git, so versions are easy to handle and the files can always be updated directly. Proposed with it: the tool's checks run on every pull request, so a catalog that breaks the conventions is not merged; a release (a git tag) publishes a set of type versions to the platform, while git history is the working history and a type's own version (`shelf@1`) is what saved models depend on; saved models never change with a later commit, since `InstallCatalog` copies types into the model; shared connector kinds live in a repository of their own that ranges depend on at a pinned version; large assets (meshes, textures) go to Git LFS or asset storage the catalog refers to; and a range's preconfigured models could be files in its repository too (see the open question on a declarative model file). The owner added the same day: people work through a convenient interface on top of git rather than with git itself, and AI is used to create catalog data as automatically as possible, for example from product data such as dimensions, drawings and existing product records. Proposed with it: generated data is a proposal like any other change, a pull request that passes the same checks and is reviewed before release, so the checks are what make generated catalogs safe to use; a generated catalog can come with a small assembly test (parts that should connect do), as the storage domain's story test does for the demo catalog.
  Still to decide: what the agreement between host and micro-frontend contains, and how much of the catalog authoring tool comes first.
- [ ] How does editing a preconfigured model placed in a room work? Raised by the owner 11 Dec 2026: a room planner offers a selection of preconfigured PAX wardrobes. Editing one, in the full PAX planner as the fallback, must not change the preconfigured wardrobe; the room is updated to a new model made for the edited version. Proposed with the owner the same day:
  - A preconfigured wardrobe is a published, fixed version owned by the range's team, reached by a permalink (model and version). The room places it pinned.
  - Editing makes a new model owned by the user, copied on write and recording the version it was based on, like a fork, so a planner can say what it came from and later offer updates of the original.
  - Pointing the room at the new model is an action in the room's log: undoing it in the room brings the preconfigured wardrobe back, and the user's copy stays.
  Points to decide:
  - When the copy is made: when the PAX planner opens, or on the first change (proposed, so looking leaves no empty copies).
  - How the room learns the new id: the room planner opens the PAX planner with a way back and gets the id on return, or follows the copy as soon as it exists. Part of the agreement between planners, as with micro-frontends.
  - Later edits of the user's own copy: the room follows its latest version (the reverse of pinning preconfigured ones), or each save is a new version the room is moved to by an action.
  - Model ids: models are named by file today (`bookcase`); permalinks and copies need ids, probably ULIDs like entities, with a name as a label.
  - Where the selection of preconfigured wardrobes lives: product content owned by the range's team, a list of permalinks, perhaps in the range's catalog data.
- [ ] What can a room change in a model placed in it? Raised by the owner 11 Dec 2026, extending the question above on what a model sees of a model placed in it. A kitchen is one model placed in a room: its run of cabinets fits a corner, but the island must be free to move on the floor to suit the other furniture. A dining set (a table and chairs combined in a simple planner) is placed in a dining room, and its chairs must still move. Direction from the owner: the editor of the placed model decides what can be done with it, so the kitchen offers two groups to handle one by one. Proposed with it:
  - What can move is derived where possible: a group of the placed model that has no mates to the rest (the island) can be moved on its own; the range's team can lock or expose more than that.
  - The room stores where: a moved island is an override on the placed instance, recorded in the room's log, not written back to the kitchen model. The kitchen says what is in it; the room says where it stands in this room, so a preconfigured kitchen stays unchanged (see the question on editing a preconfigured model) and undo of the move happens in the room.
  - Chairs fit the table's place in the room: placed next to a wall, a table's chairs rearrange to the best fit. As a pure behaviour this needs to know what is around the table (walls, other furniture, room to pull a chair out), which depends on the question below on which domains others may depend on. Still open: whether a chair placed by hand takes part in the rearrangement, and what happens to chairs that no longer fit.
- [ ] Which domains may other domains depend on? Direction from the owner 11 Dec 2026: the architecture domain could be one that other domains may depend on, or perhaps only its most basic parts that never change, such as the basic properties of floors and walls. Furniture then knows what a wall or a floor is (a table against a wall, a kitchen run in a corner) without each domain defining it. Ground rule 2 in `CLAUDE.md` today says only that `core` and `authoring` never import a domain package; a domain depending on another domain is not yet covered. Proposed: a small, stable base package of building elements (floor, wall surface, opening), which the architecture domain builds on and furniture domains depend on, so the larger architecture domain can change without moving every furniture domain with it. Dependencies would still never point from the base back to the domains using it. Partly answered 13 Dec 2026 with the owner: storage meets a wall through a shared connector kind (`wall-floor-junction`) that the architecture domain exposes, knowing only its name, so no package dependency is needed for that (see "Placing things against the room"). A base package may still be needed where furniture must know more, such as chairs rearranging next to a wall.
- [ ] Where does a type go that belongs in more than one room? Furniture domains are split by room (see "Furniture domain: dining"), but a chair can be at home at a dining table, a desk and a kitchen island. Options: each room domain has its own types; a shared furniture catalog that room domains reuse; or one domain depending on another, which the rule that dependencies point towards the core does not yet cover. Raised 11 Dec 2026; not needed for the first dining catalog.
- [ ] When more than one part type could support a required connector (a metal and a plastic pin), how is the default chosen? The web view's supporting-parts gesture refuses today. A kit or article in the catalog (see "Commerce domain"), naming the parts that come together, is the likely answer. A related question: can two required connectors share one supporting part? Today each gets its own.
- [ ] How do parts whose size depends on their neighbours work, such as walls bounded by the walls they meet and rails or shelves spanning between two supports? Options: continuous (a length parameter with limits, derived from mates; a violation when out of range), discrete (variants, changed by an explicit swap command, never silently), or both. A telescopic rail could be two parts with a sliding mate. The principle is to store relationships and derive geometry. This needs a step beyond tree placement plus loop checks, since a part held at both ends is a loop, and it is closely related to moving an anchored part after mates exist. Phases 3 and 4. For walls, partly answered 13 Dec 2026: surfaces are planes and their extents are derived from where they meet other planes (see "Surfaces are planes").
- [ ] How do custom-made worktops work? Raised by the owner 14 Dec 2026 (card "Worktops domain: custom-made worktops on any base range"). Worktops are a domain of their own (a `worktops` package), not part of a kitchen: a made-to-measure worktop lies on whatever base range carries it (kitchen base cabinets, a bathroom vanity, a laundry range, storage units), knows nothing of any particular range, and no range owns it. Direction from the owner:
  - The worktop is recalculated when its base changes. Reordering the base's sections moves a sink cutout with the sink's section; separating a section from its row splits the worktop into two pieces.
  - Base sections differ in depth, so the worktop meets its base through a surface on top of it rather than a line or a point.

  Proposed with it:
  - A surface connector in the core, next to point and linear connectors (see "Linear connectors"): each base section exposes its top as a surface in its own frame, with its own depth, under a shared connector kind (such as `base-top`). Worktops meet any range through the kind's name only, as storage meets a wall through `wall-floor-junction`, so no domain imports another (see "Which domains may other domains depend on?").
  - The worktop is derived, not mated. The model stores the intent (which run it covers, material, thickness, overhangs, edge profiles), and a worktop domain module derives its pieces from the top surfaces beneath, as the architecture module derives edges from planes. Touching surfaces make one piece and a gap splits it; a cutout belongs to the section that needs it, so it follows that section. Moving the base is the only command, and the worktop is a pure function of it.

  Points to decide:
  - Differing depths: the worktop follows each section (a stepped front), takes the deepest, or has a set depth with the front edges aligned.
  - Identity on split and join: which piece keeps the worktop's id and settings when it splits, and what happens when two pieces meet again. The same problem as which space keeps its identity when spaces split or merge.
  - Overrides on one piece, such as a manual overhang or a joint position: kept or dropped when the pieces are derived again.
  - What custom-made covers: length and depth within limits, end and corner shapes, cutouts (sink, hob, tap holes), edge profiles, material and thickness, joints where a piece is too long or turns a corner.
  - Against the room: fitting to walls (scribing, upstands, splashbacks), and whether that needs more of the architecture domain than a connector kind.
  - Outputs: a bill of materials and a production description for each made-to-measure piece.
- [ ] How are the sections of a kitchen run reordered? Raised by the owner 14 Dec 2026 (card "Reorder sections in a kitchen run"). A user changes the order of the sections in a run (base cabinets, the sink section, the hob section, tall units), for example by dragging one to another place in the row, and the run closes up around it. Whatever depends on a section moves with it: the worktop is derived again and the sink cutout follows the sink's section (see "How do custom-made worktops work?"). Direction from the owner: a kitchen can be seen as framed storage, but it is quite unlike the open storage built so far, where neighbouring sections share a side panel. In framed storage each section is a whole carcass of its own, so a section can be lifted out and put back elsewhere in the row without taking a panel from its neighbours; in open storage the same change means rebuilding the panels on both sides. Proposed with it:
  - A reorder is one authoring action, turned into commands, so it undoes in one step, and the sections keep their ids and settings: only their order and positions change.
  - The run is an assembly whose sections are its members, placed side by side along the run, so a reorder changes where each section sits in the run, not what it is.

  Points to decide:
  - Where kitchens live: framed storage as part of the storage domain (kitchen types in its catalog, beside open storage), or a kitchen domain package of its own. And whether framed and open storage share part types and connector kinds, or only the core.
  - How a run holds its order: sections mated side to side, so moving one means disconnecting and reconnecting its neighbours, or sections placed by their order along a line (such as the wall–floor junction), so a reorder only changes the order and the positions are derived.
  - The gesture: drag a section to a new slot, step it left or right, or both, and what the pointer shows while dragging. Close to the question above of how a drag takes a part to another place it fits.
  - Sections of different widths and depths: how the run reflows, and what happens at a corner, a filler or an end panel.
  - Separating a section from the row: whether a reorder may leave a gap, or that is a separate action (it splits the worktop).
- [ ] When do mated parts separate? Raised by the owner 14 Dec 2026, who asked for an answer as general as possible: in a simple row of connected articles, pulling the end articles away should separate that section, and assembling a LEGO kit should behave as the bricks do. Today there are three separate rules: the authoring move breaks every mate between the moved subtree and the rest and re-plugs required connectors where they land (see "Assemblies"); parts hung on a line come along with the line, and a hung part moved on its own comes off it (see "Linear connectors"); a template member stays in its group within the join distance of the anchor (see "Templates"). None covers a row of peers, such as cabinets mated side by side along a wall: dragging the end cabinet today also breaks its mate with the wall junction it should keep sliding on. Proposed, for the authoring move (the core's `MoveEntity` stays strict):
  - **Each mate pulls apart one way.** A mate has a release direction, the axis along which its two parts come apart (along a stud, out of a hole), read from its connector's frame, and its freedom, which the core already records (fixed, sliding, rotating, snapping).
  - **What moves grows until it can get out.** When a selection moves in a direction, each mate that crosses its edge opens if the direction pulls along the mate's release direction (it is broken), slides if the direction is within its freedom (it is kept, as along a line), and otherwise blocks: the part on the other side joins what moves. This repeats until every crossing mate opens or slides. If what moves reaches an anchored part, the move is refused. What moves always includes everything under the selection in the parent tree, so a shelf's pins, its children, never block it.
  - **LEGO.** Pulling a brick in the middle of a wall upward takes along everything clamped above it, including a brick that bridges it and a neighbour, which then lets go of that neighbour; the bricks below release. Dragging any brick sideways moves the whole model, since studs block sideways. Nothing in the rule depends on which way is up, so bricks built upside down or on their side would work the same, once the core can place them so (see "Gravity is special"). Resting on something under gravity is the special case of a release direction pointing up.
  - **A row of cabinets A–B–C–D on a wall.** Pulling A outward along the wall slides its wall mate and opens A–B, so A separates; selecting A and B and pulling them separates that section; moving the wall takes the whole row. Pulling B straight out from the wall depends on the side connection, which the connector kind says: cabinets that only stand side by side may slide past each other, so B comes out alone; cabinets bolted together block it, so the whole row comes off the wall, as it would in reality. A worktop is derived, so it splits by itself when a section separates (see "How do custom-made worktops work?").
  - **Two gestures.** Pick and place, as when assembling LEGO: the part is pulled off along the release direction of its own mates, which decides what comes along, and the landing place decides the new mates (open compatible connectors that coincide are mated, as required connectors are re-plugged today). A drag: a continuous move, in which sliding and blocking apply all along. Either way the result depends only on the model before and the move, not on timing, so the action stays pure.
  - **Release direction and blocking are inferred from the connector frame and the connector kind** (decided with the owner 14 Dec 2026), not declared in a field of their own on each kind in the catalog.
  - **The connector kind says which axis of the frame releases** (decided with the owner 14 Dec 2026). A connector frame is only a position and a yaw (see "Core API, phase 1"), so the way it faces is always horizontal: that is the axis for a pin in a hole or a cabinet against a wall. A kind can instead name up or down, as a stud releases upward and the tube under a brick downward, which the facing cannot express. Frames stay as they are. Bricks built upside down or on their side still wait for full rotation in the core (see "Gravity is special").
  - **Pushing into peers is refused for now** (decided with the owner 14 Dec 2026). Moving A into B does not push B and the row ahead of it: the move is refused as an overlap, as no-overlap does today. Pushing may come later as a behaviour.
  - It keeps what is built: a moved shelf takes its pins and is re-plugged where it lands, a rail takes its hooks (they block sideways, and the rail is what moves), and moving one frame of a wardrobe splits it off when frames are not fixed together. Template groups stay a mechanism of their own for now, by distance rather than mates (but see "How does selection work, and should a template's members be peers?").

  Points to decide:
  - Mixed directions: a chunk whose crossing mates release different ways (Technic pins, studs facing sideways). Either the drag picks the direction, or a move with no way out is refused.
  - How a kind says what it blocks: a kind that slides (a line) or is fixed is clear, but two cabinets standing side by side and two bolted together need different kinds, or one kind with a choice.
  - Whether a mate breaks as soon as it opens, or a part dropped within a snap distance of its old mate re-mates: the 1 mm re-plug tolerance, or a larger distance for some kinds.
  - Subassemblies, as in LEGO instructions: a part built on its own and then attached as one piece needs multi-select or a group to move as a chunk (see "How does selection work, and should a template's members be peers?").
- [ ] How does selection work, and should a template's members be peers? Raised by the owner 14 Dec 2026 (card "Multi-select, and selecting a group before its members").
  - **Multi-select.** Selecting several entities at once, not only one entity or one level of a group, so a user can pick out a section of a row, such as the two end cabinets, or a LEGO subassembly built on its own, and move it as one piece (see "When do mated parts separate?").
  - **Group before members.** Today the first click on a member of a group selects the article and further clicks widen the selection: the slot type, then the group (see "Templates"). The owner finds that easy to understand, but thinks the opposite order more logical: the first click on a member of a group or template selects the whole group, and further clicks drill down to the slot type and then the article.
  - **A template's members as peers.** The owner is not completely happy with the table as the anchor of a dining set, and would prefer all members of a template to be peers, none holding the others. Dragging the table would then move only the table; moving the set means selecting the group, which the selection order above makes natural.

  Points to decide:
  - Which selection order to use, and whether assemblies (a bookcase and its shelves) follow the same order as templates.
  - How drilling down combines with multi-select (a modifier key to add to the selection, a drag rectangle, or both).
  - With peers and no anchor: what the join distance is measured from (the group's footprint, or the nearest member), what happens to the anchor slot and `dragTarget`, and whether a template needs any member to hold the others at all.
