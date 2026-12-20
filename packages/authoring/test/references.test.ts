import {
  type Catalog,
  type Command,
  incomplete,
  modelReferenceOf,
  referenceModule,
  rowOfPart,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  copyOn,
  land,
  offeredConnectors,
  replaceWithReference,
  type Session,
  startSession,
  updateReference,
} from "../src/index.js";
import { placeAlong } from "./placing.js";

// A wall whose foot is a line along its x axis, and sections 0.6 m wide that stand on it
// by their back and line up side by side: a small kitchen, placed in a room by reference.
const catalog: Catalog = {
  name: "references",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    side: { matesWith: ["side"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0] },
        },
      ],
    },
    {
      id: "section@1",
      label: "Section",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
  ],
};

const foot = { entity: "wall", connector: "foot" };

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A room with a wall and a row of three sections from 1 m along it. */
function room(): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    },
  ];
  let n = 0;
  let session = startSession(catalog, seed, {
    actor: "test",
    modules: [referenceModule],
    newId: () => `e${++n}`,
  });
  for (const along of [1, 1.6, 2.2])
    session = ok(placeAlong(session, "section@1", foot, along));
  return session;
}

const row = ["e1", "e2", "e3"];

/** The kitchen model: the row copied into a model of its own. */
function kitchen(from: Session) {
  const kitchen = startSession(catalog, [], {
    actor: "test",
    modules: [referenceModule],
  });
  const editor = kitchen.editor.fork();
  const copied = copyOn(editor, from.editor.model, row, "kitchen", "Kitchen");
  if (!copied.ok) throw new Error(copied.violations[0]?.message);
  return editor.model;
}

describe("copying a selection into a model of its own", () => {
  it("keeps the parts where they stood, as one group", () => {
    const from = room();
    const model = kitchen(from);
    expect(model.entities.get("kitchen")?.components.members).toEqual(row);
    for (const id of row)
      expect(worldTransform(model, id)).toEqual(
        worldTransform(from.editor.model, id),
      );
    // The row stands by the part that stood on the wall; the others hang on it.
    expect(model.entities.get("e1")?.components.transform).toBeDefined();
    expect(model.entities.get("e2")?.components.transform).toBeUndefined();
  });

  it("offers the connectors it leaves open", () => {
    const offered = offeredConnectors(kitchen(room()), "kitchen");
    expect(offered.map((c) => c.name).sort()).toEqual(
      ["e1.back", "e1.left", "e2.back", "e3.back", "e3.right"].sort(),
    );
    // Without a group, the whole model is placed: here the same parts.
    expect(
      offeredConnectors(kitchen(room()))
        .map((c) => c.name)
        .sort(),
    ).toEqual(offered.map((c) => c.name).sort());
    const back = offered.find((c) => c.name === "e1.back");
    expect(back?.required).toBe("when-available");
    expect(back?.frame.position[0]).toBeCloseTo(1);
  });

  it("keeps a group selected first, as a room's windows are", () => {
    const from = room();
    const editor = from.editor.fork();
    editor.dispatch({ type: "CreateEntity", id: "g", selectsFirst: true });
    editor.dispatch({ type: "AddToGroup", group: "g", member: "e1" });
    const target = startSession(catalog, [], { actor: "test" }).editor.fork();
    const copied = copyOn(target, editor.model, ["g", "e1"], "k", "K");
    expect(copied.ok).toBe(true);
    expect(target.model.entities.get("g")?.components.selectsFirst).toBe(true);
  });

  it("refuses part of a group", () => {
    const from = room();
    const editor = from.editor.fork();
    editor.dispatch({ type: "CreateEntity", id: "g", label: "G" });
    editor.dispatch({ type: "AddToGroup", group: "g", member: "e1" });
    const target = startSession(catalog, [], { actor: "test" }).editor.fork();
    const copied = copyOn(target, editor.model, ["e1"], "k", "K");
    expect(copied.ok).toBe(false);
    if (!copied.ok) expect(copied.violations[0]?.code).toBe("part-of-a-group");
  });
});

describe("copying parts in rows", () => {
  it("holds the rows made in the copy in its group, not their parts", () => {
    const from = room();
    const target = startSession(catalog, [], { actor: "test" }).editor.fork();
    const copied = copyOn(
      target,
      from.editor.model,
      ["wall", ...row],
      "k",
      "K",
    );
    if (!copied.ok) throw new Error(copied.violations[0]?.message);
    const rowOfE1 = rowOfPart(target.model, "e1");
    expect(rowOfE1).toBeDefined();
    for (const id of row) expect(rowOfPart(target.model, id)).toBe(rowOfE1);
    expect(target.model.entities.get("k")?.components.members).toEqual([
      "wall",
      rowOfE1,
    ]);
  });

  it("refuses parts of a row whose own parent it leaves out", () => {
    const from = room();
    const editor = from.editor.fork();
    const r = rowOfPart(editor.model, "e1") as string;
    for (const command of [
      {
        type: "CreateEntity",
        id: "stove",
        transform: { position: [0, 0, 0] },
      },
      { type: "SetParent", entity: r, parent: "stove" },
    ] as const) {
      const result = editor.dispatch(command);
      if (!result.ok) throw new Error(JSON.stringify(result.violations));
    }
    const target = startSession(catalog, [], { actor: "test" }).editor.fork();
    const copied = copyOn(target, editor.model, ["e2"], "k", "K");
    expect(copied.ok).toBe(false);
    if (!copied.ok) expect(copied.violations[0]?.message).toContain("stove");
  });
});

describe("a reference in place of the selection", () => {
  const placed = () => {
    const from = room();
    const model = kitchen(from);
    const reference = {
      model: "kitchen-1",
      version: 2,
      group: "kitchen",
      connectors: offeredConnectors(model, "kitchen"),
    };
    return ok(replaceWithReference(from, row, "kitchen-1", reference));
  };

  it("stands where the parts stood, every back on the wall", () => {
    const session = placed();
    const model = session.editor.model;
    for (const id of row) expect(model.entities.has(id)).toBe(false);
    const ref = session.steps.at(-1)?.entity as string;
    expect(modelReferenceOf(model, ref)?.model).toBe("kitchen-1");
    const at = worldTransform(model, ref);
    expect(at.position[0]).toBeCloseTo(0);
    expect(at.position[2]).toBeCloseTo(0);
    const mated = (model.entities.get(ref)?.components.mates ?? []).map(
      (m) => m.connector,
    );
    expect(mated.sort()).toEqual(["e1.back", "e2.back", "e3.back"]);
    expect(incomplete(model)).toEqual([]);
    expect(session.steps.at(-1)?.label).toBe("Place kitchen-1 by reference");
  });

  it("takes the place of a part in the middle of a row, the parts beside it staying", () => {
    const from = room();
    const kitchen = startSession(catalog, [], {
      actor: "test",
      modules: [referenceModule],
    });
    const editor = kitchen.editor.fork();
    const copied = copyOn(editor, from.editor.model, ["e2"], "k", "Middle");
    if (!copied.ok) throw new Error(copied.violations[0]?.message);
    const reference = {
      model: "middle-1",
      version: 1,
      group: "k",
      connectors: offeredConnectors(editor.model, "k"),
    };
    const session = ok(
      replaceWithReference(from, ["e2"], "middle-1", reference),
    );
    const model = session.editor.model;
    expect(model.entities.has("e2")).toBe(false);
    // The row neither closes up nor comes apart: the reference stands in its place,
    // and the parts on either side keep theirs.
    for (const id of ["e1", "e3"])
      expect(worldTransform(model, id)).toEqual(
        worldTransform(from.editor.model, id),
      );
    const ref = session.steps.at(-1)?.entity as string;
    const mated = (model.entities.get(ref)?.components.mates ?? []).map(
      (m) => m.connector,
    );
    // Mated with the parts beside it, and fitted onto the wall by its section's back.
    expect(mated.sort()).toEqual(["e2.back", "e2.left", "e2.right"]);
  });

  it("moves along its wall, wherever the move asks, and fits again there", () => {
    let session = placed();
    const ref = session.steps.at(-1)?.entity as string;
    // Asked half a metre along and most of a metre out, it stays on its wall.
    session = ok(land(session, ref, [0.5, 0, 0.8], 0.01));
    const model = session.editor.model;
    expect(worldTransform(model, ref).position[0]).toBeCloseTo(0.5);
    expect(model.entities.get(ref)?.components.mates).toHaveLength(3);
  });

  it("updates to a newer version, keeping what still fits", () => {
    let session = placed();
    const ref = session.steps.at(-1)?.entity as string;
    const old = modelReferenceOf(session.editor.model, ref);
    const fewer = (old?.connectors ?? []).filter(
      (c) => !c.name.startsWith("e3"),
    );
    session = ok(updateReference(session, ref, 3, fewer));
    const model = session.editor.model;
    expect(modelReferenceOf(model, ref)?.version).toBe(3);
    expect(
      (model.entities.get(ref)?.components.mates ?? [])
        .map((m) => m.connector)
        .sort(),
    ).toEqual(["e1.back", "e2.back"]);
  });

  it("leaves a back that meets no wall open, under Incomplete", () => {
    let session = placed();
    const ref = session.steps.at(-1)?.entity as string;
    const old = modelReferenceOf(session.editor.model, ref);
    // The kitchen's third section was pulled 1 m out from the wall.
    const moved = (old?.connectors ?? []).map((c) =>
      c.name === "e3.back"
        ? {
            ...c,
            frame: {
              ...c.frame,
              position: [c.frame.position[0], 0, 1] as [number, number, number],
            },
          }
        : c,
    );
    session = ok(updateReference(session, ref, 3, moved));
    expect(incomplete(session.editor.model)).toEqual([
      { entity: ref, kind: "unconnected", connector: "e3.back" },
    ]);
  });
});
