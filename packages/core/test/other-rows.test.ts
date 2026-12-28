import { describe, expect, it } from "vitest";
import {
  type Command,
  createEditor,
  type DomainModule,
  type Editor,
  type EntityId,
  incomplete,
  parseCatalog,
  partRow,
  partsOfRow,
  rowOfPart,
  rowParts,
  worldTransform,
} from "../src/index.js";

// See "A second way to line up" and "A row can own parts that do not line up in it" in the
// spec: a shelf that hangs in a row on a wall, or stands on its feet in a row of boxes.
const box = {
  id: "box@1",
  connectors: [
    { name: "back", kind: "foot", frame: { position: [0, 0, -0.3] } },
    { name: "left", kind: "low-side", frame: { position: [-0.3, 0, 0] } },
    { name: "right", kind: "low-side", frame: { position: [0.3, 0, 0] } },
  ],
  row: { type: "low-row@1", back: "back", left: "left", right: "right" },
};
const shelf = {
  id: "shelf@1",
  connectors: [
    {
      name: "back",
      kind: "hook",
      frame: { position: [0, 0.8, -0.2] },
      required: true,
    },
    { name: "left", kind: "high-side", frame: { position: [-0.3, 0.8, -0.2] } },
    { name: "right", kind: "high-side", frame: { position: [0.3, 0.8, -0.2] } },
  ],
  row: { type: "high-row@1", back: "back", left: "left", right: "right" },
  otherRows: [
    {
      type: "low-row@1",
      back: "foot-back",
      left: "foot-left",
      right: "foot-right",
    },
  ],
};
const rowType = (id: string) => ({
  id,
  behaviours: [{ type: "row-group" }],
  members: [{ type: "row-member" }],
});
const data = {
  name: "ways",
  connectorKinds: {
    hook: { matesWith: ["wall"] },
    wall: { matesWith: ["hook"] },
    foot: { matesWith: ["skirting"] },
    skirting: { matesWith: ["foot"] },
    "low-side": { matesWith: ["low-side"] },
    "high-side": { matesWith: ["high-side"] },
  },
  rowTypes: [rowType("low-row@1"), rowType("high-row@1")],
  types: [
    box,
    shelf,
    { id: "leg@1" },
    {
      id: "room@1",
      connectors: [
        {
          name: "foot",
          kind: "skirting",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 6] },
        },
        {
          name: "face",
          kind: "wall",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 6],
            upEnds: [0, 2.4],
          },
        },
      ],
    },
  ],
};
const catalog = parseCatalog(data);

/** Gives a shelf its feet, 10 cm under it. */
const feet: DomainModule = {
  name: "feet",
  components: {},
  connectors(model, id) {
    if (model.entities.get(id)?.components.instanceOf !== "shelf@1") return [];
    const at = (x: number, z: number) => ({
      position: [x, -0.1, z] as const,
    });
    return [
      { name: "foot-back", kind: "foot", frame: at(0, -0.2), instead: "back" },
      { name: "foot-left", kind: "low-side", frame: at(-0.3, 0.1) },
      { name: "foot-right", kind: "low-side", frame: at(0.3, 0.1) },
    ];
  },
};

const ref = (entity: EntityId, connector: string) => ({ entity, connector });

function ok(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

/** A wall, a box on it at 1 m, and a shelf hung at 3 m, 1.5 m up. */
function room() {
  const editor = createEditor({ actor: "test", modules: [feet] });
  ok(editor, { type: "InstallCatalog", catalog });
  ok(editor, {
    type: "CreateEntity",
    id: "room",
    instanceOf: "room@1",
    transform: { position: [0, 0, 0] },
  });
  for (const [id, instanceOf] of [
    ["box", "box@1"],
    ["box2", "box@1"],
    ["shelf", "shelf@1"],
  ] as const)
    ok(editor, { type: "CreateEntity", id, instanceOf });
  ok(editor, {
    type: "Connect",
    from: ref("box", "back"),
    to: ref("room", "foot"),
    along: 1,
  });
  ok(editor, {
    type: "Connect",
    from: ref("box2", "left"),
    to: ref("box", "right"),
  });
  ok(editor, {
    type: "Connect",
    from: ref("shelf", "back"),
    to: ref("room", "face"),
    along: 3,
    up: 1.5,
  });
  return editor;
}

const takeDown = (editor: Editor) =>
  ok(editor, {
    type: "Disconnect",
    from: ref("shelf", "back"),
    to: ref("room", "face"),
  });
const rowTypeOfPart = (editor: Editor, id: EntityId) =>
  editor.model.entities.get(rowOfPart(editor.model, id) ?? "")?.components
    .rowType;
const rows = (editor: Editor) =>
  [...editor.model.entities.values()].filter(
    (e) => e.components.rowType !== undefined,
  ).length;

describe("a second way to line up", () => {
  it("lines up by the way it is mated: in a wall row while it hangs", () => {
    const editor = room();
    expect(partRow(editor.model, "shelf")?.back).toBe("back");
    expect(rowTypeOfPart(editor, "shelf")).toBe("high-row@1");
  });

  it("stands in a row of the other type once it stands by that way", () => {
    const editor = room();
    takeDown(editor);
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "foot-back"),
      to: ref("room", "foot"),
      along: 4,
    });
    expect(partRow(editor.model, "shelf")?.back).toBe("foot-back");
    expect(rowTypeOfPart(editor, "shelf")).toBe("low-row@1");
    expect(worldTransform(editor.model, "shelf").position[1]).toBeCloseTo(0.1);
    // Its old row went as its only part left it.
    expect(rows(editor)).toBe(2);
  });

  it("goes into the row it is joined to by a side, which opens for it", () => {
    const editor = room();
    takeDown(editor);
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "foot-left"),
      to: ref("box", "right"),
    });
    expect(rowParts(editor.model, "box")).toEqual(["box", "shelf", "box2"]);
    expect(rowOfPart(editor.model, "shelf")).toBe(
      rowOfPart(editor.model, "box"),
    );
    expect(worldTransform(editor.model, "box2").position[0]).toBeCloseTo(2.2);
    // It stands on the line by its own back, as every part of a row does.
    expect(
      editor.model.entities
        .get("shelf")
        ?.components.mates?.some((m) => m.connector === "foot-back"),
    ).toBe(true);
    expect(rows(editor)).toBe(1);
  });

  it("hangs in a wall row again once taken back up", () => {
    const editor = room();
    takeDown(editor);
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "foot-back"),
      to: ref("room", "foot"),
      along: 4,
    });
    ok(editor, {
      type: "Disconnect",
      from: ref("shelf", "foot-back"),
      to: ref("room", "foot"),
    });
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "back"),
      to: ref("room", "face"),
      along: 4,
      up: 1.5,
    });
    expect(rowTypeOfPart(editor, "shelf")).toBe("high-row@1");
  });

  it("meets what its back needs by a derived connector standing in for it", () => {
    const editor = room();
    takeDown(editor);
    const gaps = () =>
      incomplete(editor.model).filter((g) => g.kind === "unconnected");
    expect(gaps()).toEqual([
      { entity: "shelf", kind: "unconnected", connector: "back" },
    ]);
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "foot-back"),
      to: ref("room", "foot"),
      along: 4,
    });
    expect(gaps()).toEqual([]);
  });

  it("refuses a type whose ways share a connector, or that has no way of its own", () => {
    const refusal = (type: object) => {
      const editor = createEditor({ actor: "test" });
      const result = editor.dispatch({
        type: "InstallCatalog",
        catalog: parseCatalog({ ...data, types: [type] }),
      });
      return result.ok ? undefined : result.violations[0]?.code;
    };
    expect(refusal(shelf)).toBeUndefined();
    expect(
      refusal({ ...shelf, otherRows: [{ ...box.row, back: "back" }] }),
    ).toBe("invalid-run");
    const { row: _, ...rowless } = shelf;
    expect(refusal(rowless)).toBe("invalid-run");
    expect(
      refusal({
        ...shelf,
        otherRows: [{ ...shelf.otherRows[0], type: "no-row@1" }],
      }),
    ).toBe("unknown-row-type");
  });
});

describe("a row owning parts that do not line up in it", () => {
  it("keeps them out of its order, and goes when its last part leaves", () => {
    const editor = room();
    const row = rowOfPart(editor.model, "shelf") as EntityId;
    ok(editor, {
      type: "CreateEntity",
      id: "leg",
      instanceOf: "leg@1",
      parent: row,
      transform: { position: [0, 0, 0] },
    });
    expect(partsOfRow(editor.model, row)).toEqual(["shelf"]);
    takeDown(editor);
    ok(editor, {
      type: "Connect",
      from: ref("shelf", "foot-back"),
      to: ref("room", "foot"),
      along: 4,
    });
    expect(editor.model.entities.has(row)).toBe(false);
  });
});
