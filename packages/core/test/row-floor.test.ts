// Rows on the floor (see "Sixth slice" under "Rows are entities" in the spec, decided with
// the owner 20 Dec 2026): a part standing on the floor by its bottom while it is in no row
// makes a row of one, and every part of a row on the floor stands on it by its bottom, as
// on a wall by its back.

import { describe, expect, it } from "vitest";
import {
  type Command,
  createEditor,
  type Editor,
  type EntityId,
  parseCatalog,
  rowOfPart,
  worldTransform,
} from "../src/index.js";

const catalog = parseCatalog({
  name: "floor-rows",
  connectorKinds: {
    back: { matesWith: ["line"] },
    line: { matesWith: ["back"] },
    side: { matesWith: ["side"] },
    bottom: { matesWith: ["floor"] },
    floor: { matesWith: ["bottom"] },
  },
  rowTypes: [
    {
      id: "test/base-row@1",
      behaviours: [{ type: "row-group" }],
      members: [{ type: "row-member" }],
    },
  ],
  types: [
    {
      id: "section@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        { name: "bottom", kind: "bottom", frame: { position: [0, 0, 0] } },
      ],
      row: {
        type: "test/base-row@1",
        back: "back",
        left: "left",
        right: "right",
      },
    },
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
  ],
});

const floor = { entity: "floor", connector: "floor" };
const ref = (entity: EntityId, connector: string) => ({ entity, connector });

function ok(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

function room(): Editor {
  const editor = createEditor({ actor: "test" });
  ok(editor, { type: "InstallCatalog", catalog });
  ok(editor, {
    type: "CreateEntity",
    id: "floor",
    instanceOf: "floor@1",
    transform: { position: [0, 0, 0] },
  });
  return editor;
}

/** `id` standing on the floor at `along`, `up`, turned by `yaw` on it. */
function stand(editor: Editor, id: EntityId, along: number, up = 0, yaw = 0) {
  ok(editor, { type: "CreateEntity", id, instanceOf: "section@1" });
  ok(editor, {
    type: "Connect",
    from: ref(id, "bottom"),
    to: floor,
    along,
    up,
    ...(yaw ? { yaw } : {}),
  });
}

/** `id` hung by its left side on `on`'s right. */
function hang(editor: Editor, id: EntityId, on: EntityId) {
  ok(editor, { type: "CreateEntity", id, instanceOf: "section@1" });
  ok(editor, { type: "Connect", from: ref(id, "left"), to: ref(on, "right") });
}

const bottomOf = (editor: Editor, id: EntityId) =>
  editor.model.entities
    .get(id)
    ?.components.mates?.find((m) => m.connector === "bottom");

const at = (editor: Editor, id: EntityId) =>
  worldTransform(editor.model, id).position.map(
    (v) => Math.round(v * 1e6) / 1e6 + 0,
  );

describe("a part on the floor", () => {
  it("makes a row of one once it stands on the floor by its bottom", () => {
    const editor = room();
    stand(editor, "a", 1);
    expect(rowOfPart(editor.model, "a")).toBe("a.row");
    expect(editor.model.entities.get("a.row")?.components.rowType).toBe(
      "test/base-row@1",
    );
  });

  it("stands a part hung on it by its side on the floor too, where it is", () => {
    const editor = room();
    stand(editor, "a", 1, 2);
    hang(editor, "b", "a");
    expect(rowOfPart(editor.model, "b")).toBe("a.row");
    const mate = bottomOf(editor, "b");
    expect(mate?.along).toBeCloseTo(1.6, 9);
    expect(mate?.up).toBeCloseTo(2, 9);
  });

  it("keeps the facing of a turned row for the part it stands", () => {
    const editor = room();
    stand(editor, "a", 1, 2, Math.PI / 2);
    hang(editor, "b", "a");
    const mate = bottomOf(editor, "b");
    expect(mate?.yaw).toBeCloseTo(Math.PI / 2, 9);
    expect(at(editor, "b")).toEqual(
      at(editor, "a").map((v, i) =>
        i === 2 ? Math.round((v - 0.6) * 1e6) / 1e6 + 0 : v,
      ),
    );
  });
});

describe("a row on the floor", () => {
  function three(yaw = 0): Editor {
    const editor = room();
    stand(editor, "a", 1, 2, yaw);
    hang(editor, "b", "a");
    hang(editor, "c", "b");
    return editor;
  }

  it("slides as one when one part's bottom slides", () => {
    const editor = three();
    ok(editor, {
      type: "Slide",
      from: ref("b", "bottom"),
      to: floor,
      along: 2.1,
      up: 3,
    });
    expect(["a", "b", "c"].map((id) => at(editor, id))).toEqual([
      [1.5, 0, 3],
      [2.1, 0, 3],
      [2.7, 0, 3],
    ]);
  });

  it("closes up behind a part leaving its middle, along the floor", () => {
    const editor = three();
    ok(editor, { type: "Disconnect", from: ref("b", "bottom"), to: floor });
    ok(editor, {
      type: "Disconnect",
      from: ref("b", "left"),
      to: ref("a", "right"),
    });
    expect(rowOfPart(editor.model, "c")).toBe("a.row");
    expect(at(editor, "c")).toEqual([1.6, 0, 2]);
  });

  it("closes up a turned row up the floor, the way it runs", () => {
    // Turned a quarter, the row runs along -z, which is down the floor's `up`.
    const editor = three(Math.PI / 2);
    ok(editor, { type: "Disconnect", from: ref("b", "bottom"), to: floor });
    ok(editor, {
      type: "Disconnect",
      from: ref("b", "left"),
      to: ref("a", "right"),
    });
    expect(at(editor, "c")).toEqual([1, 0, 1.4]);
    expect(bottomOf(editor, "c")?.up).toBeCloseTo(1.4, 9);
  });

  it("moves its row's place as a part is given a place of its own and loses it", () => {
    const editor = three();
    ok(editor, { type: "Disconnect", from: ref("a", "bottom"), to: floor });
    ok(editor, { type: "Disconnect", from: ref("b", "bottom"), to: floor });
    ok(editor, { type: "Disconnect", from: ref("c", "bottom"), to: floor });
    ok(editor, {
      type: "MoveEntity",
      entity: "a",
      transform: { position: [3, 0, 0] },
    });
    ok(editor, {
      type: "Connect",
      from: ref("a", "bottom"),
      to: floor,
      along: 4,
      up: 2,
    });
    ok(editor, { type: "ClearTransform", entity: "a" });
    expect(worldTransform(editor.model, "a.row").position).toEqual(
      worldTransform(editor.model, "a").position,
    );
    // Standing again, it stood the rest of its row on the floor with it.
    for (const id of ["b", "c"]) expect(bottomOf(editor, id)).toBeDefined();
  });
});
