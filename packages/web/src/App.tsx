import {
  billOfMaterials,
  type Gap,
  incomplete,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Camera, Vector3 } from "three";
import { parts, type Spot, shifted, spots } from "./scene.js";
import {
  type ActionResult,
  type AttachResult,
  assemblyOf,
  attach,
  type DragAxis,
  dragAxis,
  nudge,
  remove,
  rowPitch,
  type Session,
  snapDrag,
  snugSpots,
  startDemoSession,
  subtree,
  UNIT,
  undo,
} from "./session.js";
import { Viewport } from "./Viewport.js";

const COLOURS = ["#d8b48a", "#8e9aa6", "#a8744a", "#7fa37f", "#b07fb0"];

interface Status {
  tone: "info" | "ok" | "error";
  text: string;
}

/** ", bringing 4 supporting parts", or nothing. */
function bringing(count: number): string {
  if (count === 0) return "";
  return `, bringing ${count} supporting part${count === 1 ? "" : "s"}`;
}

/** How far one press of an arrow key moves an assembly along the floor; Shift for less. */
const FLOOR_STEP = 0.1;
const FINE_STEP = 0.01;

/**
 * The floor axis closest to where the view faces for an arrow key: right/left along the
 * screen's right, up/down away from and towards the viewer. Snapped to x or z, so an
 * assembly moves square to the room whatever the camera angle.
 */
function floorDirection(camera: Camera | undefined, key: string): Vec3 {
  const forward = new Vector3(0, 0, -1);
  if (camera) camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() === 0) forward.set(0, 0, -1);
  forward.normalize();
  const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0));
  const v =
    key === "ArrowUp"
      ? forward
      : key === "ArrowDown"
        ? forward.clone().negate()
        : key === "ArrowRight"
          ? right
          : right.clone().negate();
  return Math.abs(v.x) >= Math.abs(v.z)
    ? [Math.sign(v.x), 0, 0]
    : [0, 0, Math.sign(v.z)];
}

/** "3 hole rows up" or "24 cm": how far a move goes, for the status line. */
function distanceMoved(axis: DragAxis | undefined, total: Vec3): string {
  if (axis?.along === "rows") {
    const rows = Math.round(Math.abs(total[1]) / axis.pitch);
    return `${rows} hole row${rows === 1 ? "" : "s"} ${total[1] > 0 ? "up" : "down"}`;
  }
  return `${Math.round(Math.hypot(total[0], total[2]) * 100)} cm`;
}

/** The status after a move: what moved, how far, and what came along. */
function movedStatus(
  entity: string,
  axis: DragAxis | undefined,
  total: Vec3,
  result: Extract<ActionResult, { ok: true }>,
): Status {
  const model = result.session.editor.model;
  const label = model.entities.get(entity)?.components.label ?? entity;
  const followed = subtree(model, entity).size - 1;
  const commands = result.step.commands.length;
  return {
    tone: "ok",
    text: `Moved ${label} ${distanceMoved(axis, total)}${followed > 0 ? `, with the ${followed} part${followed === 1 ? "" : "s"} under it` : ""} (${commands} command${commands === 1 ? "" : "s"}).`,
  };
}

const isZero = (v: Vec3) => v[0] === 0 && v[1] === 0 && v[2] === 0;

/**
 * A drag under way: the session it began from, the snapped offset the pointer is at, and
 * what the core made of moving there (undefined while the offset is none). The drop
 * commits that result, so it is one step, as a held arrow key is.
 */
interface Drag {
  readonly entity: string;
  readonly axis: DragAxis;
  readonly base: Session;
  readonly offset: Vec3;
  readonly result: ActionResult | undefined;
}

function describeGap(gap: Gap): string {
  return gap.kind === "unplaced"
    ? `${gap.entity} is not placed`
    : `${gap.entity}: ${gap.connector} not connected`;
}

export function App() {
  const [session, setSession] = useState(startDemoSession);
  const [selected, setSelected] = useState<TypeRef | undefined>();
  const [hovered, setHovered] = useState<Spot | undefined>();
  const [status, setStatus] = useState<Status>({
    tone: "info",
    text: "Pick a part on the left. The places it fits light up.",
  });
  const [highlight, setHighlight] = useState<string | undefined>();
  // A part or assembly chosen in the scene, to move or delete. Only while no palette part
  // is picked.
  const [chosen, setChosen] = useState<string | undefined>();
  const camera = useRef<Camera | undefined>(undefined);

  const model = session.editor.model;
  // The newest session, also between a move and the render it causes, so a held arrow
  // key, whose presses can come faster than renders, moves from where the last one left.
  const latest = useRef(session);
  latest.current = session;
  /** Makes `next` the session, at once for the next key press and for the next render. */
  const commit = useCallback((next: typeof session) => {
    latest.current = next;
    setSession(next);
  }, []);
  // A held arrow key: the session before it and how far it has moved so far, so the whole
  // hold is one step, worked out from where it began.
  const hold = useRef<
    { entity: string; base: typeof session; total: Vec3 } | undefined
  >(undefined);
  // The selection before the clicks of a double-click, which re-select the clicked part.
  const beforeClicks = useRef<string | undefined>(undefined);
  // The drag under way, kept in a ref for the pointer events and in state for drawing.
  const dragRef = useRef<Drag | undefined>(undefined);
  const [drag, setDragState] = useState<Drag | undefined>();
  const setDrag = useCallback((next: Drag | undefined) => {
    dragRef.current = next;
    setDragState(next);
  }, []);
  const types = session.catalog.types;
  const colourOf = useCallback(
    (type: TypeRef) =>
      COLOURS[types.findIndex((t) => t.id === type) % COLOURS.length] ??
      "#cccccc",
    [types],
  );
  const labelOf = useCallback(
    (type: TypeRef) => model.types.get(type)?.label ?? type,
    [model],
  );

  const drawn = useMemo(() => parts(model), [model]);
  // The chosen part or assembly with everything that moves with it, drawn outlined.
  const outlined = useMemo(
    () =>
      chosen && model.entities.has(chosen)
        ? subtree(model, chosen)
        : new Set<string>(),
    [model, chosen],
  );
  const spotsByType = useMemo(
    () => new Map(types.map((t) => [t.id, spots(model, t.id)] as const)),
    [model, types],
  );
  const shown = selected ? (spotsByType.get(selected) ?? []) : [];
  // Spots where the part would also complete something, found by asking the core.
  const snug = useMemo(
    () => (selected ? snugSpots(session, selected, shown) : new Set<string>()),
    [session, selected, shown],
  );
  const bom = useMemo(() => billOfMaterials(model, { root: UNIT }), [model]);
  const gaps = useMemo(() => incomplete(model, { root: UNIT }), [model]);

  // Hovering a spot asks the core what attaching there would do. Nothing is committed.
  const preview: AttachResult | undefined = useMemo(
    () =>
      selected && hovered ? attach(session, selected, hovered.ref) : undefined,
    [session, selected, hovered],
  );
  // While dragging, the moving parts drawn faded where they are.
  const faded = useMemo(
    () =>
      drag && !isZero(drag.offset)
        ? subtree(drag.base.editor.model, drag.entity)
        : new Set<string>(),
    [drag],
  );
  const ghosts = useMemo(() => {
    if (drag) {
      // Where the drag would take them: what the core accepted, or, in red, what it did not.
      if (isZero(drag.offset)) return [];
      return shifted(
        drawn.filter((p) => faded.has(p.id)),
        drag.offset,
      );
    }
    if (!preview?.ok) return [];
    // The part and the supporting parts it brings.
    const created = new Set(preview.step.created);
    return parts(preview.session.editor.model).filter((p) => created.has(p.id));
  }, [preview, drag, drawn, faded]);

  // While a spot is hovered, the status says what the core would make of it.
  const hoverStatus: Status | undefined =
    selected && preview
      ? preview.ok
        ? {
            tone: "info",
            text: `${labelOf(selected)} snaps here with ${preview.mates} connection${preview.mates === 1 ? "" : "s"}${bringing(preview.step.created.length - 1)}.`,
          }
        : {
            tone: "error",
            text: `Won't fit: ${preview.violations[0]?.message ?? ""}`,
          }
      : undefined;
  const dragStatus: Status | undefined =
    drag?.result === undefined
      ? undefined
      : drag.result.ok
        ? {
            tone: "info",
            text: `Drop to move ${model.entities.get(drag.entity)?.components.label ?? drag.entity} ${distanceMoved(drag.axis, drag.offset)}. Esc cancels.`,
          }
        : {
            tone: "error",
            text: `Won't move here: ${drag.result.violations[0]?.message ?? ""}`,
          };
  const shownStatus = dragStatus ?? hoverStatus ?? status;

  const pick = useCallback(
    (spot: Spot) => {
      if (!selected) return;
      const base = latest.current;
      const result =
        preview && hovered?.key === spot.key && base === session
          ? preview
          : attach(base, selected, spot.ref);
      if (!result.ok) {
        setStatus({
          tone: "error",
          text: `Rejected by the core: ${result.violations[0]?.message ?? ""}`,
        });
        return;
      }
      commit(result.session);
      hold.current = undefined;
      setHovered(undefined);
      setHighlight(result.step.entity);
      setStatus({
        tone: "ok",
        text: `Attached ${result.step.entity} with ${result.mates} connection${result.mates === 1 ? "" : "s"}${bringing(result.step.created.length - 1)} (${result.step.commands.length} commands).`,
      });
    },
    [selected, preview, hovered, session, commit],
  );

  const undoLast = useCallback(() => {
    const current = latest.current;
    const last = current.steps.at(-1);
    if (!last) return;
    commit(undo(current));
    hold.current = undefined;
    setHovered(undefined);
    setHighlight(undefined);
    setChosen(undefined);
    setStatus({ tone: "info", text: `Undid: ${last.label}.` });
  }, [commit]);

  const choose = useCallback(
    (entity: string | undefined) => {
      setChosen(entity);
      hold.current = undefined;
      if (entity === undefined) return;
      const e = model.entities.get(entity);
      const type = e?.components.instanceOf;
      if (e?.components.members !== undefined) {
        setStatus({
          tone: "info",
          text: `Selected ${e.components.label ?? entity} (${entity}) and all its parts. Drag it along the floor, or use the arrow keys: ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm; Esc lets go.`,
        });
        return;
      }
      const pitch = rowPitch(model, entity);
      const moves =
        pitch === undefined
          ? ""
          : ` Drag it, or press ↑/↓, to move it along the hole rows (${Math.round(pitch * 1000)} mm each).`;
      setStatus({
        tone: "info",
        text: `Selected ${entity}${type ? ` (${labelOf(type)})` : ""}.${moves} Backspace deletes it; double-click selects its unit; Esc lets go.`,
      });
    },
    [model, labelOf],
  );

  // Double-click: the assembly the part belongs to, or the next one up if that is already
  // chosen, so nested assemblies (frames in a wardrobe) can be reached.
  // The clicks of a double-click have already selected the part, so it steps up from the
  // selection before them.
  const chooseAssembly = useCallback(
    (entity: string) => {
      const before = beforeClicks.current;
      const from =
        before !== undefined &&
        model.entities.has(before) &&
        subtree(model, before).has(entity)
          ? before
          : entity;
      const assembly =
        assemblyOf(model, from) ?? (from !== entity ? from : undefined);
      if (assembly !== undefined) choose(assembly);
    },
    [model, choose],
  );

  // A first click remembers what was selected, for a double-click that may follow.
  const clickPart = useCallback(
    (entity: string | undefined, clicks = 1) => {
      if (clicks > 1) return;
      beforeClicks.current = chosen;
      choose(entity);
    },
    [chosen, choose],
  );

  // Arrow keys move the chosen part one hole row up or down, or the chosen assembly along
  // the floor, through the authoring move: pins follow, or nothing changes.
  const moveChosen = useCallback(
    (key: string, fine: boolean, repeat: boolean) => {
      if (!chosen) return;
      const current = latest.current;
      const model = current.editor.model;
      const e = model.entities.get(chosen);
      let by: Vec3;
      if (e?.components.members !== undefined) {
        const step = fine ? FINE_STEP : FLOOR_STEP;
        const d = floorDirection(camera.current, key);
        by = [d[0] * step, 0, d[2] * step];
      } else {
        const pitch = rowPitch(model, chosen);
        if (pitch === undefined) {
          setStatus({
            tone: "info",
            text: `${chosen} is not moved with the arrow keys. Double-click it to select its unit, and move that.`,
          });
          return;
        }
        if (key !== "ArrowUp" && key !== "ArrowDown") {
          setStatus({
            tone: "info",
            text: `${chosen} moves up and down along the holes. Double-click it to select its unit, and move that.`,
          });
          return;
        }
        by = [0, key === "ArrowUp" ? pitch : -pitch, 0];
      }
      // A held key keeps adding to one move from where the hold began; a new press starts
      // a new step.
      const held =
        repeat && hold.current?.entity === chosen ? hold.current : undefined;
      const base = held?.base ?? current;
      const before = held?.total ?? [0, 0, 0];
      const total: Vec3 = [
        before[0] + by[0],
        before[1] + by[1],
        before[2] + by[2],
      ];
      const result = nudge(base, chosen, total);
      if (!result.ok) {
        setStatus({
          tone: "error",
          text: `Won't move: ${result.violations[0]?.message ?? ""}`,
        });
        return;
      }
      hold.current = { entity: chosen, base, total };
      commit(result.session);
      setHighlight(undefined);
      setStatus(movedStatus(chosen, dragAxis(model, chosen), total, result));
    },
    [chosen, commit],
  );

  // Dragging the chosen part or assembly: each new snapped offset is tried through the
  // authoring move from where the drag began; the drop commits the last one.
  const chosenAxis = useMemo(
    () => (chosen && !selected ? dragAxis(model, chosen) : undefined),
    [model, chosen, selected],
  );
  const dragStart = useCallback(() => {
    if (!chosen || !chosenAxis) return;
    hold.current = undefined;
    setDrag({
      entity: chosen,
      axis: chosenAxis,
      base: latest.current,
      offset: [0, 0, 0],
      result: undefined,
    });
  }, [chosen, chosenAxis, setDrag]);
  const dragMove = useCallback(
    (raw: Vec3) => {
      const d = dragRef.current;
      if (!d) return;
      const offset = snapDrag(d.axis, raw);
      if (offset.every((v, i) => v === d.offset[i])) return;
      const result = isZero(offset)
        ? undefined
        : nudge(d.base, d.entity, offset);
      setDrag({ ...d, offset, result });
    },
    [setDrag],
  );
  const dragDrop = useCallback(() => {
    const d = dragRef.current;
    if (!d) return;
    setDrag(undefined);
    if (!d.result) return;
    if (!d.result.ok) {
      setStatus({
        tone: "error",
        text: `Not moved: ${d.result.violations[0]?.message ?? ""}`,
      });
      return;
    }
    // The session may have changed under the drag only by its own previews, so the base
    // is still the latest one committed.
    commit(d.result.session);
    setHighlight(undefined);
    setStatus(movedStatus(d.entity, d.axis, d.offset, d.result));
  }, [commit, setDrag]);
  const dragProps = useMemo(
    () =>
      chosenAxis
        ? {
            along:
              chosenAxis.along === "rows"
                ? ("vertical" as const)
                : ("floor" as const),
            onStart: dragStart,
            onMove: dragMove,
            onDrop: dragDrop,
          }
        : undefined,
    [chosenAxis, dragStart, dragMove, dragDrop],
  );

  const deleteChosen = useCallback(() => {
    if (!chosen) return;
    if (model.entities.get(chosen)?.components.members !== undefined) {
      setStatus({
        tone: "info",
        text: "Deleting a whole unit is not offered here; select a part to delete it.",
      });
      return;
    }
    const result = remove(latest.current, chosen);
    if (!result.ok) {
      setStatus({
        tone: "error",
        text: `Rejected by the core: ${result.violations[0]?.message ?? ""}`,
      });
      return;
    }
    commit(result.session);
    hold.current = undefined;
    setChosen(undefined);
    setHighlight(undefined);
    setStatus({
      tone: "ok",
      text: `${result.step.label}. Anything else that rested on it stays; see Incomplete.`,
    });
  }, [chosen, model, commit]);

  // The pointer cursor follows the app's idea of the hovered spot, so it resets on undo.
  useEffect(() => {
    document.body.style.cursor = hovered ? "pointer" : "";
  }, [hovered]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While dragging, only Esc counts: it cancels the drag.
      if (dragRef.current && e.key !== "Escape") {
        e.preventDefault();
        return;
      }
      // Shift is redo by habit; there is no redo, so it must not undo either.
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z"
      ) {
        e.preventDefault();
        undoLast();
      } else if (e.key.startsWith("Arrow") && chosen && !selected) {
        e.preventDefault();
        moveChosen(e.key, e.shiftKey, e.repeat);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        deleteChosen();
      } else if (e.key === "Escape" && dragRef.current) {
        setDrag(undefined);
        setStatus({ tone: "info", text: "Drag cancelled; nothing moved." });
      } else if (e.key === "Escape") {
        setSelected(undefined);
        setHovered(undefined);
        setChosen(undefined);
        setStatus({ tone: "info", text: "Part put down." });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLast, deleteChosen, moveChosen, chosen, selected, setDrag]);

  return (
    <div className="app">
      <aside className="palette">
        <h1>Space Modeller</h1>
        <p className="muted">Catalogue: {session.catalog.name}</p>
        <h2>Parts</h2>
        <ul>
          {types.map((t) => {
            const count = spotsByType.get(t.id)?.length ?? 0;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  className={t.id === selected ? "part selected" : "part"}
                  onClick={() => {
                    const picking = t.id !== selected;
                    setSelected(picking ? t.id : undefined);
                    setHovered(undefined);
                    setChosen(undefined);
                    setStatus({
                      tone: "info",
                      text: !picking
                        ? "Part put down."
                        : count === 0
                          ? `${t.label ?? t.id}: no open connector it fits right now.`
                          : `${t.label ?? t.id}: ${count} place${count === 1 ? "" : "s"} it fits light up. Hover to preview, click to attach.`,
                    });
                  }}
                >
                  <span
                    className="swatch"
                    style={{ background: colourOf(t.id) }}
                  />
                  <span className="name">{t.label ?? t.id}</span>
                  <span className="muted small">
                    {count === 0
                      ? "nowhere to attach"
                      : `${count} place${count === 1 ? "" : "s"}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="muted small">
          Orange spots also complete something already there. With no part
          picked, click a part in the scene: drag it or press ↑/↓ to move a
          shelf a hole row, Backspace deletes it. Double-click selects the whole
          unit; drag it or use the arrow keys to move it along the floor. Drag
          elsewhere to orbit, scroll to zoom. Esc lets go, ⌘Z / Ctrl+Z undoes.
        </p>
      </aside>

      <main className="stage">
        <Viewport
          parts={drawn}
          spots={shown}
          hovered={hovered?.key}
          snug={snug}
          ghosts={ghosts}
          colourOf={colourOf}
          highlight={highlight}
          onHover={setHovered}
          onPick={pick}
          selected={outlined}
          onSelect={selected ? undefined : clickPart}
          onSelectAssembly={selected ? undefined : chooseAssembly}
          camera={camera}
          drag={dragProps}
          faded={faded}
          ghostsRejected={drag?.result?.ok === false}
        />
        <div className={`status ${shownStatus.tone}`}>{shownStatus.text}</div>
      </main>

      <aside className="panel">
        <section>
          <h2>Bill of materials</h2>
          <table>
            <tbody>
              {bom.map((line) => (
                <tr key={line.type}>
                  <td>
                    <span
                      className="swatch"
                      style={{ background: colourOf(line.type) }}
                    />
                    {labelOf(line.type)}
                  </td>
                  <td className="num">{line.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>Incomplete</h2>
          {gaps.length === 0 ? (
            <p className="done">Nothing missing</p>
          ) : (
            <ul className="gaps">
              {gaps.map((g) => (
                <li key={`${g.entity}/${g.connector ?? ""}`}>
                  {/* Selects the part, so one that is not placed (and not drawn) can be deleted. */}
                  <button
                    type="button"
                    className={g.entity === chosen ? "gap chosen" : "gap"}
                    onClick={() => {
                      setSelected(undefined);
                      choose(g.entity);
                    }}
                  >
                    {describeGap(g)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2>Steps</h2>
          <button
            type="button"
            onClick={undoLast}
            disabled={session.steps.length === 0}
          >
            Undo
          </button>
          <ol className="steps">
            {session.steps.map((s) => (
              <li key={s.seq}>{s.label}</li>
            ))}
          </ol>
          <p className="muted small">
            {session.editor.log.length} commands in the log, all through the
            core's pipeline.
          </p>
        </section>
      </aside>
    </div>
  );
}
