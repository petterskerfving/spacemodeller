# Dragging an entity in the scene

How a drag in the web client runs, from pointer press to drop. While the pointer moves, each new snapped offset is tried as a whole move on a fork of the editor and only drawn as ghosts; the model changes once, on drop, through the same command path as any other action.

This diagram is not truth: it is a sketch of the code as it stood on 16 Dec 2026 (refused steps updated 19 Dec 2026), kept by no one and likely to drift. It decides nothing and is never a source of requirements. `docs/spec.md` is the source of truth, and the code is what actually runs; where either disagrees with this file, this file is wrong. A change that deviates from it is flagged all the same (ground rule 9 in `CLAUDE.md`): its pull request names the deviation, and either updates this file or raises it with the owner.

```mermaid
sequenceDiagram
  actor U as User
  participant V as Viewport<br/>(Part, DragController)
  participant A as App.tsx
  participant S as web session.ts
  participant W as authoring<br/>(act, land, …)
  participant E as core Editor
  participant O as Outbox → server

  U->>V: pointerdown on part
  V->>V: start(from, screen, part)
  Note over V: not selected → pick() selects first,<br/>drag waits for new drag props
  V->>V: orbit controls off,<br/>listen to window pointermove/up

  U->>V: pointermove beyond CLICK_SLOP
  V->>V: build drag plane from drag.along<br/>(floor / wall facing / vertical)
  V->>A: onStart(part) → dragStart
  A->>S: dragAxis(model, entity) (already memoised)
  A->>A: setDrag(base = latest session, offset = 0)

  loop every pointermove
    U->>V: pointermove
    V->>V: ray ∩ plane → raw offset from press
    V->>A: onMove(raw) → dragMove
    A->>S: snapDrag(axis, raw)
    alt snapped offset unchanged
      A-->>A: nothing new to try
    else new offset
      A->>S: shift(base, entity, offset)
      S->>W: land (a whole row: the rest of it selected along)
      W->>E: base.editor.fork()
      Note over W: land asks each behaviour the part carries<br/>for its landing rules (LandingRules). The row<br/>offers its seams, and leave closes up the row left
      W->>E: dispatch commands on fork
      E->>E: behaviours adjust → validate → react
      E-->>W: accepted or violations
      W-->>S: ActionResult (session + step, or violations)
      S-->>A: result (base is untouched)
      A->>A: setDrag(stepFlush(drag, dragAt(drag, raw), dragAt))
      Note over A: refused → tried again every 1 cm along the<br/>pointer's path, keeps the furthest accepted<br/>(kept); lastValid(drag) is drawn
      A-->>V: ghosts where it last fitted, faded originals,<br/>row closing up live, status text (why, if refused)
    end
  end

  U->>V: pointerup
  V->>V: remove listeners, orbit controls on
  V->>A: onDrop() → dragDrop
  A->>A: d = lastValid(drag); setDrag(undefined)
  alt nothing accepted since the drag began
    A-->>U: nothing changes
  else local model
    A->>A: act(…, done = last accepted result)
    A->>A: commit(result.session) → setSession
    A-->>U: status "Moved …"
  else shared model
    A->>O: outbox.submit(intent = shift(s, …))
    O->>W: work out intent on newest view
    O-->>A: result shown at once
    O->>O: POST /api/models/:name/actions<br/>(label, commands)
    Note over O: stale → rework on others' entries,<br/>give up after 2. Rejected → dropped
    O-->>A: entries followed, view rebuilt
  end
```

## Where it lives

- **Pointer to offset**: `DragController` in `packages/web/src/Viewport.tsx` builds the drag plane from `drag.along` (the floor, a wall's plane, or an upright plane facing the camera) and turns each pointer move into an offset from the press, in world units, before snapping. Pressing a part that is not selected selects it first; the drag starts once the new selection's drag props arrive.
- **Start, move, drop**: `dragStart`, `dragMove` and `dragDrop` in `packages/web/src/App.tsx`. The drag keeps the session it began from as `base`, and every move is tried against `base`, never against the previous preview.
- **Snapping and choosing the move**: `snapDrag` and `shift` in `packages/web/src/session.ts`. `snapDrag` rounds to whole steps, so pointer moves within one step try nothing new. `shift` still picks the authoring action by what the entity is, until "One move for everything" in the spec replaces it with one generic move.
- **Trying the move**: `act` in `packages/authoring/src/session.ts` runs the commands on `editor.fork()`; the core's behaviours adjust, validate and react (`Behaviour` in `packages/core/src/api.ts`).
- **A refused step**: `stepFlush` and `lastValid` in `packages/interaction/src/last-valid.ts` keep, while a step is refused, the drag's last state that was not, flush against the blocker (tried every centimetre along the pointer's path with the drag's own try, `dragAt` and its kin in `App.tsx`); that is what is drawn and dropped, and the refused result only gives the status its reason (see "A drag stays at its last valid place" in the spec, 19 Dec 2026).
- **On drop**: for a local model the last accepted preview's result is committed as it is. For a shared one, `submit` in `packages/client/src/outbox.ts` works the move out again on the newest state and sends it to the server, retrying once if others wrote first.

Walls, doors and windows, and a whole slot type have their own start, move and drop handlers in `App.tsx`, following the same pattern; a door's, a window's or a window group's step is `dragOpening` in `packages/web/src/drags.ts`.
