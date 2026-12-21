// The model inspector in the right pane: the parent tree of the whole model, each entity's
// components, behaviours and their hooks, and its mates and fellow group members (see
// "Model inspector" in the spec).
// Read-only: it only reads the model and says which entity was picked.

import type { EntityId, Model } from "@space-model/core";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ancestorsOf,
  behaviourProblemsIn,
  behavioursIn,
  componentsOf,
  componentText,
  hooksIn,
  inspectorTree,
  relatedIds,
  relatedTo,
  type TreeNode,
} from "./inspection.js";

export function Inspector({
  model,
  selected,
  onPick,
}: {
  readonly model: Model;
  /** What is selected in the scene, revealed and marked in the tree when it changes. */
  readonly selected: EntityId | undefined;
  /** An entity picked in the inspector, for the scene to select if it can. */
  readonly onPick: (id: EntityId) => void;
}) {
  const tree = useMemo(() => inspectorTree(model), [model]);
  const [marked, setMarked] = useState<EntityId | undefined>(selected);
  const [open, setOpen] = useState<ReadonlySet<EntityId>>(new Set());
  const rows = useRef(new Map<EntityId, HTMLLIElement>());
  // Set when the mark comes from outside the tree, so that row is scrolled into view.
  const [reveal, setReveal] = useState<EntityId | undefined>(selected);

  // Selecting in the scene reveals the entity: its ancestors open, it marked.
  useEffect(() => {
    if (selected === undefined) return;
    setMarked(selected);
    setReveal(selected);
  }, [selected]);
  useEffect(() => {
    if (reveal === undefined) return;
    const path = ancestorsOf(model, reveal);
    setOpen((o) =>
      path.every((id) => o.has(id)) ? o : new Set([...o, ...path]),
    );
  }, [reveal, model]);
  useEffect(() => {
    if (reveal === undefined) return;
    const row = rows.current.get(reveal);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    setReveal(undefined);
  });

  const related = useMemo(
    () =>
      marked !== undefined && model.entities.has(marked)
        ? relatedTo(model, marked)
        : undefined,
    [model, marked],
  );
  const highlighted = useMemo(
    () => (related ? relatedIds(related) : new Set<EntityId>()),
    [related],
  );

  const pick = (id: EntityId, fromList = false) => {
    setMarked(id);
    if (fromList) setReveal(id);
    onPick(id);
  };
  const toggle = (id: EntityId) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const nameOf = (id: EntityId) =>
    model.entities.get(id)?.components.label ?? id;

  const row = (node: TreeNode) => {
    const isOpen = open.has(node.id);
    const isMarked = node.id === marked;
    return (
      <li
        key={node.id}
        ref={(el) => {
          if (el) rows.current.set(node.id, el);
          else rows.current.delete(node.id);
        }}
      >
        <div
          className={[
            "inspector-row",
            isMarked ? "marked" : "",
            highlighted.has(node.id) ? "related" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {node.children.length > 0 ? (
            <button
              type="button"
              className="twist"
              onClick={() => toggle(node.id)}
              aria-label={isOpen ? `Close ${node.id}` : `Open ${node.id}`}
              aria-expanded={isOpen}
            >
              {isOpen ? "▾" : "▸"}
            </button>
          ) : (
            <span className="twist" />
          )}
          <button
            type="button"
            className="entity"
            onClick={() => pick(node.id)}
            title={node.id}
          >
            {node.label ?? node.id}
            {node.label !== undefined && (
              <span className="muted"> {node.id}</span>
            )}
            {node.type !== undefined && (
              <span className="type"> {node.type}</span>
            )}
            {node.children.length > 0 && (
              <span className="muted"> · {node.children.length}</span>
            )}
          </button>
        </div>
        {isMarked && (
          <EntityDetails
            model={model}
            id={node.id}
            related={related}
            nameOf={nameOf}
            onGo={(id) => pick(id, true)}
          />
        )}
        {isOpen && node.children.length > 0 && (
          <ul className="inspector-tree">{node.children.map(row)}</ul>
        )}
      </li>
    );
  };

  return (
    <section className="inspector">
      <p className="muted small">
        {model.entities.size} entities, as the parent tree. Read only: picking
        one selects it in the scene where it is drawn.
      </p>
      <ul className="inspector-tree top">{tree.map(row)}</ul>
    </section>
  );
}

function EntityDetails({
  model,
  id,
  related,
  nameOf,
  onGo,
}: {
  readonly model: Model;
  readonly id: EntityId;
  readonly related: ReturnType<typeof relatedTo> | undefined;
  readonly nameOf: (id: EntityId) => string;
  readonly onGo: (id: EntityId) => void;
}) {
  const components = componentsOf(model, id);
  const behaviours = behavioursIn(model, id);
  const problems = behaviourProblemsIn(model, id);
  const go = (other: EntityId) => (
    <button
      key={other}
      type="button"
      className="go"
      onClick={() => onGo(other)}
    >
      {nameOf(other)}
    </button>
  );
  return (
    <div className="inspector-details">
      <div className="small">
        <span className="muted">id</span> {id}
      </div>
      {components.map((c) => (
        <details key={c.name} className="component">
          <summary>
            {c.name}
            {c.domain && <span className="muted"> · domain</span>}
          </summary>
          <pre>{componentText(c.value)}</pre>
        </details>
      ))}
      <div className="small">
        <span className="muted">
          {behaviours.length + problems.length > 0
            ? "Behaviours"
            : "No behaviours"}
        </span>
      </div>
      {behaviours.map((b) => {
        const said = (
          <>
            {b.name}
            <span className="muted"> · {b.sources.join(", ")}</span>
          </>
        );
        // One without parameters has nothing to open.
        if (b.params === undefined)
          return (
            <div key={b.name} className="behaviour">
              {said}
            </div>
          );
        const params = componentText(b.params);
        return (
          <details key={`${b.name} ${params}`} className="component">
            <summary>{said}</summary>
            <pre>{params}</pre>
          </details>
        );
      })}
      {problems.map((message) => (
        <div key={message} className="small problem">
          {message}
        </div>
      ))}
      <div className="small">
        <span className="muted">Lifecycle</span>
      </div>
      <ul className="hooks">
        {hooksIn(model, id).map((h) =>
          h.behaviours.length > 0 ? (
            <li key={h.name}>
              <strong>{h.name}</strong>
              <span className="muted"> · {h.behaviours.join(", ")}</span>
            </li>
          ) : (
            <li key={h.name}>{h.name}</li>
          ),
        )}
      </ul>
      {related && related.mates.length > 0 && (
        <div className="small">
          <span className="muted">Mated with</span> {related.mates.map(go)}
        </div>
      )}
      {related?.groups.map((g) => (
        <div key={g.group} className="small">
          <span className="muted">In group</span> {go(g.group)}
          {g.others.length > 0 && (
            <>
              <span className="muted"> with</span> {g.others.map(go)}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
