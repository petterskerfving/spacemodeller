// Rows for models made before rows were entities (see "Rows are entities" in the spec):
// opening such a model makes a row of every run lined up side by side, as one step.

import type { Catalog, Command, EntityId, Model } from "@space-model/core";
import { rowOfPart, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  formRows,
  rowlessRuns,
  type Session,
  standRows,
  startSession,
  undo,
  unstoodRows,
} from "../src/index.js";

const catalog: Catalog = {
  name: "rows",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    side: { matesWith: ["side"] },
    bottom: { matesWith: ["floor"] },
    floor: { matesWith: ["bottom"] },
  },
  types: [
    {
      id: "floor@1",
      connectors: [
        {
          name: "floor",
          kind: "floor",
          frame: { position: [0, 0, 0] },
          surface: { direction: [1, 0, 0], up: [0, 0, 1] },
        },
      ],
    },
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
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        { name: "bottom", kind: "bottom", frame: { position: [0, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
  ],
};

const ref = (entity: EntityId, connector: string) => ({ entity, connector });

function send(session: Session, command: Command) {
  const result = session.editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

const rows = (model: Model) =>
  [...model.entities.values()]
    .filter((e) => e.components.rowType !== undefined)
    .map((e) => e.id);

/**
 * Two runs on a wall, `a b c` and `d e`, then taken out of their rows, as parts lined up
 * before rows were entities stood: placed by their mates alone, with no parent.
 */
function older(): Session {
  const session = startSession(catalog, [], { actor: "test" });
  send(session, {
    type: "CreateEntity",
    id: "wall",
    instanceOf: "wall@1",
    transform: { position: [0, 0, 0] },
  });
  const run = (ids: EntityId[], along: number) => {
    for (const [i, id] of ids.entries()) {
      send(session, { type: "CreateEntity", id, instanceOf: "section@1" });
      const prev = ids[i - 1];
      send(
        session,
        prev === undefined
          ? {
              type: "Connect",
              from: ref(id, "back"),
              to: ref("wall", "foot"),
              along,
            }
          : { type: "Connect", from: ref(id, "left"), to: ref(prev, "right") },
      );
    }
  };
  run(["a", "b", "c"], 1);
  run(["d", "e"], 3);
  for (const id of ["a", "b", "c", "d", "e"]) {
    send(session, { type: "SetParent", entity: id });
    send(session, { type: "ClearTransform", entity: id });
  }
  expect(rows(session.editor.model)).toEqual([]);
  return session;
}

describe("making rows of a model made before rows were entities", () => {
  it("finds each run lined up side by side that is in no row", () => {
    expect(rowlessRuns(older().editor.model)).toEqual([
      ["a", "b", "c"],
      ["d", "e"],
    ]);
  });

  it("makes a row of each, as one step, each part keeping its place", () => {
    const before = older();
    const where = (s: Session, id: EntityId) =>
      worldTransform(s.editor.model, id).position;
    const result = formRows(before);
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    const model = result.session.editor.model;
    expect(rows(model)).toEqual(["a.row", "d.row"]);
    for (const id of ["a", "b", "c"])
      expect(rowOfPart(model, id)).toBe("a.row");
    for (const id of ["d", "e"]) expect(rowOfPart(model, id)).toBe("d.row");
    for (const id of ["a", "b", "c", "d", "e"])
      expect(where(result.session, id)).toEqual(where(before, id));
    expect(result.step.label).toBe(
      "Make 2 rows of the parts lined up side by side",
    );
    expect(rowlessRuns(model)).toEqual([]);
    expect(undo(result.session).editor.model).toEqual(before.editor.model);
  });

  it("is refused where every part is already in a row", () => {
    const result = formRows(startSession(catalog, [], { actor: "test" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("nothing-to-row");
  });
});

describe("standing every part of a row made before on its wall", () => {
  /** A row a b c on a wall whose b and c stand on nothing, as rows made before did. */
  function unstood(): Session {
    const session = startSession(catalog, [], { actor: "test" });
    send(session, {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    });
    for (const [i, id] of ["a", "b", "c"].entries()) {
      send(session, { type: "CreateEntity", id, instanceOf: "section@1" });
      send(
        session,
        i === 0
          ? {
              type: "Connect",
              from: ref(id, "back"),
              to: ref("wall", "foot"),
              along: 1,
            }
          : {
              type: "Connect",
              from: ref(id, "left"),
              to: ref(["a", "b", "c"][i - 1] as EntityId, "right"),
            },
      );
    }
    for (const id of ["b", "c"])
      send(session, {
        type: "Disconnect",
        from: ref(id, "back"),
        to: ref("wall", "foot"),
      });
    return session;
  }

  it("finds the rows with a part standing on nothing", () => {
    expect(unstoodRows(unstood().editor.model)).toEqual(["a.row"]);
  });

  it("stands each of them on the wall where it is, as one step", () => {
    const before = unstood();
    const result = standRows(before);
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    const model = result.session.editor.model;
    for (const id of ["b", "c"]) {
      expect(
        model.entities
          .get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.along,
      ).toBeCloseTo(id === "b" ? 1.6 : 2.2, 9);
      expect(worldTransform(model, id)).toEqual(
        worldTransform(before.editor.model, id),
      );
    }
    expect(result.step.label).toBe(
      "Stand every part of a row where its row stands",
    );
    expect(unstoodRows(model)).toEqual([]);
    expect(undo(result.session).editor.model).toEqual(before.editor.model);
  });

  it("is refused where every part stands on its line", () => {
    const result = standRows(standRowsOnce());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("nothing-to-stand");
  });

  function standRowsOnce(): Session {
    const result = standRows(unstood());
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    return result.session;
  }
});

describe("a run on the floor made before rows were entities", () => {
  /**
   * A run a b c on the floor, as one was made before: only a stands on the floor, by its
   * bottom, and b and c hang on it by their sides, with no row.
   */
  function onTheFloor(): Session {
    const session = startSession(catalog, [], { actor: "test" });
    send(session, {
      type: "CreateEntity",
      id: "floor",
      instanceOf: "floor@1",
      transform: { position: [0, 0, 0] },
    });
    for (const [i, id] of ["a", "b", "c"].entries()) {
      send(session, { type: "CreateEntity", id, instanceOf: "section@1" });
      send(
        session,
        i === 0
          ? {
              type: "Connect",
              from: ref(id, "bottom"),
              to: ref("floor", "floor"),
              along: 1,
              up: 2,
            }
          : {
              type: "Connect",
              from: ref(id, "left"),
              to: ref(["a", "b", "c"][i - 1] as EntityId, "right"),
            },
      );
    }
    for (const id of ["b", "c"])
      send(session, {
        type: "Disconnect",
        from: ref(id, "bottom"),
        to: ref("floor", "floor"),
      });
    for (const id of ["a", "b", "c"]) {
      send(session, { type: "SetParent", entity: id });
      send(session, { type: "ClearTransform", entity: id });
    }
    expect(rows(session.editor.model)).toEqual([]);
    return session;
  }

  it("gets a row when opened, every part standing on the floor by its bottom", () => {
    const before = onTheFloor();
    expect(rowlessRuns(before.editor.model)).toEqual([["a", "b", "c"]]);
    const formed = formRows(before);
    if (!formed.ok) throw new Error(JSON.stringify(formed.violations));
    // Making the row stands its parts where its first part stands, so none is left to stand.
    const model = formed.session.editor.model;
    expect(rows(model)).toEqual(["a.row"]);
    expect(unstoodRows(model)).toEqual([]);
    for (const id of ["a", "b", "c"]) {
      expect(rowOfPart(model, id)).toBe("a.row");
      const mate = model.entities
        .get(id)
        ?.components.mates?.find((m) => m.connector === "bottom");
      expect(mate?.up).toBeCloseTo(2, 9);
      expect(worldTransform(model, id)).toEqual(
        worldTransform(before.editor.model, id),
      );
    }
  });
});
