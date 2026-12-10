import {
  billOfMaterials,
  type Gap,
  incomplete,
  type TypeRef,
} from "@space-model/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { parts, type Spot, spots } from "./scene.js";
import {
  type AttachResult,
  attach,
  remove,
  snugSpots,
  startDemoSession,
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
  // A part chosen in the scene, to delete. Only while no palette part is picked.
  const [chosen, setChosen] = useState<string | undefined>();

  const model = session.editor.model;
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
  const ghosts = useMemo(() => {
    if (!preview?.ok) return [];
    // The part and the supporting parts it brings.
    const created = new Set(preview.step.created);
    return parts(preview.session.editor.model).filter((p) => created.has(p.id));
  }, [preview]);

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
  const shownStatus = hoverStatus ?? status;

  const pick = useCallback(
    (spot: Spot) => {
      if (!selected) return;
      const result =
        preview && hovered?.key === spot.key
          ? preview
          : attach(session, selected, spot.ref);
      if (!result.ok) {
        setStatus({
          tone: "error",
          text: `Rejected by the core: ${result.violations[0]?.message ?? ""}`,
        });
        return;
      }
      setSession(result.session);
      setHovered(undefined);
      setHighlight(result.step.entity);
      setStatus({
        tone: "ok",
        text: `Attached ${result.step.entity} with ${result.mates} connection${result.mates === 1 ? "" : "s"}${bringing(result.step.created.length - 1)} (${result.step.commands.length} commands).`,
      });
    },
    [selected, preview, hovered, session],
  );

  const undoLast = useCallback(() => {
    const last = session.steps.at(-1);
    if (!last) return;
    setSession(undo(session));
    setHovered(undefined);
    setHighlight(undefined);
    setChosen(undefined);
    setStatus({ tone: "info", text: `Undid: ${last.label}.` });
  }, [session]);

  const choose = useCallback(
    (entity: string | undefined) => {
      setChosen(entity);
      if (entity === undefined) return;
      const type = model.entities.get(entity)?.components.instanceOf;
      setStatus({
        tone: "info",
        text: `Selected ${entity}${type ? ` (${labelOf(type)})` : ""}. Backspace deletes it; Esc lets go.`,
      });
    },
    [model, labelOf],
  );

  const deleteChosen = useCallback(() => {
    if (!chosen) return;
    const result = remove(session, chosen);
    if (!result.ok) {
      setStatus({
        tone: "error",
        text: `Rejected by the core: ${result.violations[0]?.message ?? ""}`,
      });
      return;
    }
    setSession(result.session);
    setChosen(undefined);
    setHighlight(undefined);
    setStatus({
      tone: "ok",
      text: `${result.step.label}. Anything else that rested on it stays; see Incomplete.`,
    });
  }, [chosen, session]);

  // The pointer cursor follows the app's idea of the hovered spot, so it resets on undo.
  useEffect(() => {
    document.body.style.cursor = hovered ? "pointer" : "";
  }, [hovered]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Shift is redo by habit; there is no redo, so it must not undo either.
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z"
      ) {
        e.preventDefault();
        undoLast();
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        deleteChosen();
      } else if (e.key === "Escape") {
        setSelected(undefined);
        setHovered(undefined);
        setChosen(undefined);
        setStatus({ tone: "info", text: "Part put down." });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLast, deleteChosen]);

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
          picked, click a part in the scene and press Backspace to delete it.
          Drag to orbit, scroll to zoom. Esc puts the part down, ⌘Z / Ctrl+Z
          undoes.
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
          selected={chosen}
          onSelect={selected ? undefined : choose}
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
