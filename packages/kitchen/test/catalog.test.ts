import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  CORNER,
  CORNER_EDGE,
  JUNCTION,
  WALL,
} from "@space-model/architecture";
import {
  type ActionResult,
  canExchange,
  exchange,
  exchangesFor,
  hostOf,
  land,
  runOf,
  type Session,
  startSession,
} from "@space-model/authoring";
import { placeAlong } from "@space-model/authoring/testing";
import {
  type Catalog,
  type Command,
  createEditor,
  incomplete,
  type Model,
  parentOf,
  rowOfPart,
  worldTransform,
} from "@space-model/core";
// The GLB reader is the dining package's tooling, used here by tests only.
import { bounds, readGlb } from "@space-model/dining/glb";
import { legsModule } from "@space-model/legs";
import { describe, expect, it } from "vitest";
import {
  assetFor,
  assetManifest,
  kitchenCatalog,
  kitchenModule,
} from "../src/index.js";

/** What `id` moves with, past the row it is in (see "Rows are entities" in the spec). */
function movesWith(model: Model, id: string): string | undefined {
  const row = rowOfPart(model, id);
  return row === undefined ? parentOf(model, id) : parentOf(model, row);
}

/** How far an asset may reach past its type's envelope, or fall short of it (metres). */
const TOLERANCE = 0.005;

const assetPath = (file: string) =>
  resolve(import.meta.dirname, "../assets", file);

const BASE = [
  "base-cabinet@1",
  "base-cabinet@2",
  "base-cabinet@3",
  "base-cabinet@4",
  "base-cabinet@5",
  "base-cabinet@6",
  "drawer-cabinet@1",
  "drawer-cabinet@2",
  "drawer-cabinet@3",
  "drawer-cabinet@4",
  "drawer-cabinet@5",
  "drawer-cabinet@6",
  "sink-cabinet@1",
  "sink-cabinet@2",
  "sink-cabinet@3",
  "sink-cabinet@4",
  "sink-cabinet@5",
  "stove@1",
  "stove@2",
  "stove@3",
  "stove@4",
  "stove@5",
  "stove@6",
  "stove@7",
  "stove-electric@1",
  "stove-electric@2",
  "stove-electric@3",
  "stove-electric@4",
  "stove-electric@5",
  "stove-electric@6",
  "stove-electric@7",
  "fridge-built-in@1",
  "fridge-built-in@2",
  "fridge-built-in@3",
  "fridge-built-in@4",
];
/** The base sections that say where click to add puts them first, and how. */
const CORNER_FIRST: Record<string, string> = {
  "base-cabinet@6": "kitchen/from-corner",
  "drawer-cabinet@6": "kitchen/from-corner",
  "sink-cabinet@5": "kitchen/from-corner",
  "stove@7": "kitchen/from-corner",
  "stove-electric@7": "kitchen/from-corner",
  "fridge-built-in@4": "kitchen/in-corner",
};
/** The newest version of each base section, standing on the floor by its `bottom`. */
const FLOOR_STANDING = [
  "base-cabinet@3",
  "drawer-cabinet@3",
  "sink-cabinet@2",
  "stove@3",
  "stove-electric@3",
  "fridge-built-in@2",
];
const WALL_SECTIONS = [
  "wall-cabinet@1",
  "wall-cabinet-double@1",
  "wall-cabinet-low@1",
  "hood-modern@1",
  "hood-large@1",
  "hood-modern@2",
  "hood-large@2",
  "wall-cabinet@2",
  "wall-cabinet-double@2",
  "wall-cabinet-low@2",
  "wall-cabinet@3",
  "wall-cabinet-double@3",
  "wall-cabinet-low@3",
  "hood-modern@3",
  "hood-large@3",
];
/** Corner sections (see "Seventh slice" under "Rows are entities" in the spec). */
const CORNERS = ["corner-cabinet@1", "wall-corner-cabinet@1"];
const SECTIONS = [...BASE, ...WALL_SECTIONS, ...CORNERS];
const baseTypes = kitchenCatalog.types.filter((t) => BASE.includes(t.id));
const wallTypes = kitchenCatalog.types.filter((t) =>
  WALL_SECTIONS.includes(t.id),
);

describe("the kitchen catalog", () => {
  it("installs the base and wall sections that line up in runs", () => {
    // Its newest sections carry the kitchen module's behaviours.
    const editor = createEditor({
      actor: "test",
      modules: [kitchenModule, legsModule],
    });
    expect(editor.install(kitchenCatalog).ok).toBe(true);
    expect([...editor.model.types.keys()]).toEqual(SECTIONS);
    for (const type of baseTypes) {
      // The newest also say where click to add puts them first (see "A domain chooses
      // the first place" under "Click to add" in the spec).
      expect(type.behaviours?.map((b) => b.type)).toEqual([
        "no-overlap",
        ...(CORNER_FIRST[type.id] ? [CORNER_FIRST[type.id]] : []),
      ]);
      expect(type.categories).toContain("kitchen-section");
      expect(type.run ?? type.row).toMatchObject({
        back: "back",
        left: "left",
        right: "right",
      });
    }
    for (const type of wallTypes) {
      // The newest cabinets also say they can stand on legs, and how they line up there
      // (see "Furniture domain: legs" in the spec).
      const stands = /^wall-cabinet.*@3$/.test(type.id);
      expect(type.behaviours?.map((b) => b.type)).toEqual(
        stands ? ["no-overlap", "legs/on-legs"] : ["no-overlap"],
      );
      expect(type.otherRows?.map((r) => r.type)).toEqual(
        stands ? ["kitchen/base-row@1"] : undefined,
      );
      expect(type.categories).toContain("kitchen-wall-section");
      // Hung by its top: a row's top line, 2.23 m up the wall unless placed otherwise.
      const { type: _, ...row } = type.row ?? { type: "" };
      expect(type.run ?? row).toEqual({
        back: "back",
        left: "left",
        right: "right",
        up: 2.23,
      });
    }
  });

  it("names the base-section row type from the version it came with of each base section", () => {
    // See "Rows are entities" in the spec, the second and fifth slices.
    expect(kitchenCatalog.rowTypes).toEqual([
      {
        id: "kitchen/base-row@1",
        label: "Base sections",
        behaviours: [{ type: "row-group" }],
        members: [{ type: "row-member" }],
      },
      {
        id: "kitchen/wall-row@1",
        label: "Wall sections",
        behaviours: [{ type: "row-group" }],
        members: [{ type: "row-member" }],
      },
    ]);
    const newest = [
      ["base-cabinet", 4],
      ["drawer-cabinet", 4],
      ["sink-cabinet", 3],
      ["stove", 5],
      ["stove-electric", 5],
      ["fridge-built-in", 3],
    ] as const;
    for (const [name, version] of newest) {
      const type = kitchenCatalog.types.find(
        (t) => t.id === `${name}@${version}`,
      );
      const before = kitchenCatalog.types.find(
        (t) => t.id === `${name}@${version - 1}`,
      );
      expect(type?.run).toBeUndefined();
      expect(type?.row).toEqual({ type: "kitchen/base-row@1", ...before?.run });
      // Otherwise as the version before it, with the same asset.
      const { id: _a, row: _b, ...rest } = type ?? { id: "" };
      const { id: _c, run: _d, ...was } = before ?? { id: "" };
      expect(rest).toEqual(was);
      expect(assetFor(`${name}@${version}`, "real-time")).toBe(
        assetFor(`${name}@${version - 1}`, "real-time"),
      );
    }
    const group = kitchenCatalog.exchangeGroups?.find(
      (g) => g.id === "base-sections@6",
    );
    expect(group?.types).toEqual(BASE.filter((id) => !CORNER_FIRST[id]));
  });

  it("has new versions of the newest base sections saying where click to add puts them first", () => {
    // See "A domain chooses the first place" under "Click to add" in the spec.
    for (const [id, behaviour] of Object.entries(CORNER_FIRST)) {
      const [name, version] = id.split("@") as [string, string];
      const was = `${name}@${Number(version) - 1}`;
      const type = kitchenCatalog.types.find((t) => t.id === id);
      const before = kitchenCatalog.types.find((t) => t.id === was);
      const { id: _a, behaviours, ...rest } = type ?? { id: "" };
      const { id: _b, behaviours: had, ...same } = before ?? { id: "" };
      // Otherwise as the version before it, with the same asset.
      expect(rest).toEqual(same);
      expect(behaviours).toEqual([...(had ?? []), { type: behaviour }]);
      expect(assetFor(id, "real-time")).toBe(assetFor(was, "real-time"));
    }
    const group = kitchenCatalog.exchangeGroups?.find(
      (g) => g.id === "base-sections@7",
    );
    expect(group?.types).toEqual(BASE);
  });

  it("names the wall-section row type in the newest version of each wall cabinet and hood", () => {
    // See "Rows are entities" in the spec, the fifth slice: wall cabinets and hoods share
    // one row type.
    const newest = [
      ["wall-cabinet", 2],
      ["wall-cabinet-double", 2],
      ["wall-cabinet-low", 2],
      ["hood-modern", 3],
      ["hood-large", 3],
    ] as const;
    for (const [name, version] of newest) {
      const type = kitchenCatalog.types.find(
        (t) => t.id === `${name}@${version}`,
      );
      const before = kitchenCatalog.types.find(
        (t) => t.id === `${name}@${version - 1}`,
      );
      expect(type?.run).toBeUndefined();
      expect(type?.row).toEqual({ type: "kitchen/wall-row@1", ...before?.run });
      // Otherwise as the version before it, with the same asset.
      const { id: _a, row: _b, ...rest } = type ?? { id: "" };
      const { id: _c, run: _d, ...was } = before ?? { id: "" };
      expect(rest).toEqual(was);
      expect(assetFor(`${name}@${version}`, "real-time")).toBe(
        assetFor(`${name}@${version - 1}`, "real-time"),
      );
    }
    const group = (id: string) =>
      kitchenCatalog.exchangeGroups?.find((g) => g.id === id)?.types;
    expect(group("wall-sections@2")).toEqual([
      "wall-cabinet@1",
      "wall-cabinet@2",
      "wall-cabinet-double@1",
      "wall-cabinet-double@2",
      "wall-cabinet-low@1",
      "wall-cabinet-low@2",
    ]);
    expect(group("hoods@3")).toEqual([
      "hood-modern@1",
      "hood-large@1",
      "hood-modern@2",
      "hood-large@2",
      "hood-modern@3",
      "hood-large@3",
    ]);
  });

  it("installs beside the architecture catalog, sharing the wall's back kind", () => {
    // Its door types carry the architecture module's behaviours.
    const editor = createEditor({
      actor: "test",
      modules: [architectureModule, kitchenModule, legsModule],
    });
    expect(editor.install(architectureCatalog).ok).toBe(true);
    expect(editor.install(kitchenCatalog).ok).toBe(true);
  });

  it("has every wall section 0.86 m wide, its back and sides along the top of its back", () => {
    for (const type of wallTypes) {
      const [w, h, d] = type.envelope?.size ?? [0, 0, 0];
      expect(w).toBe(0.86);
      const at = (name: string) =>
        type.connectors?.find((c) => c.name === name);
      expect(at("back")?.frame.position).toEqual([0, h, -d / 2]);
      expect(at("back")?.kind).toBe("wall-surface-back");
      // From its third version a cabinet can stand on legs instead (28 Dec 2026).
      expect(at("back")?.required).toBe(
        /^wall-cabinet.*@3$/.test(type.id) ? "when-available" : true,
      );
      // At the back, so a deeper hood and a cabinet both stand flat against the wall.
      expect(at("left")?.frame.position).toEqual([-0.43, h, -d / 2]);
      expect(at("right")?.frame.position).toEqual([0.43, h, -d / 2]);
      expect(at("left")?.kind).toBe("kitchen-wall-side");
    }
  });

  it("has a line up the wall from the middle of each stove's back, which a hood is held on", () => {
    // From @2, a hood's bottom at least 75 cm over a gas hob and 65 cm over an electric
    // one, on the 0.9 m counter; at most 1 m over either. @1 stays as first published.
    for (const [id, lowest] of [
      ["stove@1", 1.4],
      ["stove-electric@1", 1.4],
      ["stove@2", 1.65],
      ["stove-electric@2", 1.55],
    ] as const) {
      const line = kitchenCatalog.types
        .find((t) => t.id === id)
        ?.connectors?.find((c) => c.name === "hood");
      expect(line).toEqual({
        name: "hood",
        kind: "stove-hood-line",
        frame: { position: [0, 0, -0.45] },
        line: { direction: [0, 1, 0], ends: [lowest, 1.9] },
      });
    }
    for (const id of [
      "hood-modern@1",
      "hood-large@1",
      "hood-modern@2",
      "hood-large@2",
    ]) {
      const held = kitchenCatalog.types
        .find((t) => t.id === id)
        ?.connectors?.find((c) => c.name === "stove");
      // At the bottom middle of its back, standing in for its back on the wall; from
      // the @2s on, required while the model has a stove (the owner, 16 Dec 2026).
      expect(held).toEqual({
        name: "stove",
        kind: "hood-on-stove",
        frame: { position: [0, 0, -0.285] },
        instead: "back",
        ...(id.endsWith("@2") ? { required: "when-available" } : {}),
      });
    }
  });

  it("advises on where the sink, stove and fridge stand, by their categories", () => {
    expect(kitchenCatalog.checks?.map((c) => [c.id, c.spacing])).toEqual([
      ["sink-stove-worktop@1", { from: "sink", to: "stove", atLeast: 0.6 }],
      ["fridge-stove-apart@1", { from: "fridge", to: "stove", atLeast: 0.5 }],
      ["stove-side-wall@1", { from: "stove", toLineEnd: true, atLeast: 0.3 }],
    ]);
    // Each category a check names is one of the base sections'.
    const categories = new Set(
      kitchenCatalog.types.flatMap((t) => t.categories ?? []),
    );
    for (const check of kitchenCatalog.checks ?? []) {
      for (const c of [check.spacing.from, check.spacing.to]) {
        if (c !== undefined) expect(categories.has(c)).toBe(true);
      }
    }
  });

  it("has guides that line wall cabinets up over the base sections, never mated", () => {
    // The newest sections with a worktop say where on it a wall cabinet usually goes, 55 cm
    // over the counter; not the stoves, which a hood goes over, nor the fridge.
    const usual = [
      "base-cabinet@5",
      "drawer-cabinet@5",
      "sink-cabinet@4",
      "base-cabinet@6",
      "drawer-cabinet@6",
      "sink-cabinet@5",
    ];
    for (const type of baseTypes) {
      expect(type.connectors?.find((c) => c.name === "above")).toEqual({
        name: "above",
        kind: "wall-section-guide",
        frame: { position: [0, 0, -0.45] },
        line: {
          direction: [0, 1, 0],
          ...(usual.includes(type.id) ? { usual: 1.45 } : {}),
        },
        snap: true,
      });
    }
    for (const id of [
      "wall-cabinet@1",
      "wall-cabinet-double@1",
      "wall-cabinet-low@1",
    ]) {
      expect(
        kitchenCatalog.types
          .find((t) => t.id === id)
          ?.connectors?.find((c) => c.name === "below"),
      ).toEqual({
        name: "below",
        kind: "wall-section-guided",
        frame: { position: [0, 0, -0.22] },
        snap: true,
      });
    }
  });

  it("has the newest stoves say a hood usually hangs as low as the hob allows", () => {
    for (const [id, low] of [
      ["stove@6", 1.65],
      ["stove-electric@6", 1.55],
    ] as const) {
      const hood = kitchenCatalog.types
        .find((t) => t.id === id)
        ?.connectors?.find((c) => c.name === "hood");
      expect(hood?.line).toEqual({
        direction: [0, 1, 0],
        ends: [low, 1.9],
        usual: low,
      });
    }
  });

  it("has every section 0.86 m wide and 0.9 m deep, its back and sides on its box", () => {
    for (const type of baseTypes) {
      expect(type.envelope?.size[0]).toBe(0.86);
      expect(type.envelope?.size[2]).toBe(0.9);
      const at = (name: string) =>
        type.connectors?.find((c) => c.name === name)?.frame.position;
      expect(at("back")).toEqual([0, 0, -0.45]);
      expect(at("left")).toEqual([-0.43, 0, 0]);
      expect(at("right")).toEqual([0.43, 0, 0]);
    }
  });
});

describe("standing on the floor", () => {
  it("gives every base section a new version with a bottom at its origin, mating with the floor", () => {
    expect(kitchenCatalog.connectorKinds["floor-surface-bottom"]).toEqual({
      matesWith: ["floor-surface"],
    });
    for (const id of FLOOR_STANDING) {
      const [name, version] = id.split("@");
      const type = kitchenCatalog.types.find((t) => t.id === id);
      const before = kitchenCatalog.types.find(
        (t) => t.id === `${name}@${Number(version) - 1}`,
      );
      expect(type?.connectors?.at(-1), id).toEqual({
        name: "bottom",
        kind: "floor-surface-bottom",
        frame: { position: [0, 0, 0] },
      });
      expect(type?.connectors?.slice(0, -1), id).toEqual(before?.connectors);
      expect({ ...type, id: "", connectors: [] }).toEqual({
        ...before,
        id: "",
        connectors: [],
      });
      expect(assetFor(id, "real-time"), id).toBe(
        assetFor(before?.id ?? "", "real-time"),
      );
    }
    for (const type of wallTypes)
      expect(type.connectors?.some((c) => c.name === "bottom")).toBe(false);
  });

  it("gives each stove a fourth version whose hood line holds one hood", () => {
    // The owner, 16 Dec 2026: a stove with its hood offers no room to another, so a
    // hood on the wall needs no stove while every stove has its hood.
    for (const name of ["stove", "stove-electric"]) {
      const type = kitchenCatalog.types.find((t) => t.id === `${name}@4`);
      const before = kitchenCatalog.types.find((t) => t.id === `${name}@3`);
      expect(type?.connectors?.find((c) => c.name === "hood")).toEqual({
        ...before?.connectors?.find((c) => c.name === "hood"),
        holds: 1,
      });
      expect(type?.connectors?.filter((c) => c.name !== "hood")).toEqual(
        before?.connectors?.filter((c) => c.name !== "hood"),
      );
      expect(assetFor(`${name}@4`, "real-time")).toBe(
        assetFor(`${name}@3`, "real-time"),
      );
    }
    const four = kitchenCatalog.exchangeGroups?.find(
      (g) => g.id === "base-sections@4",
    );
    expect(four?.types).toEqual(
      // Every base section published before they named their row type.
      expect.arrayContaining([
        "stove@4",
        "stove-electric@4",
        ...BASE.filter(
          (id) => !kitchenCatalog.types.find((t) => t.id === id)?.row,
        ),
      ]),
    );
  });

  it("offers them beside the earlier versions in a third group of base sections", () => {
    const was = kitchenCatalog.exchangeGroups?.find(
      (g) => g.id === "base-sections@2",
    );
    const now = kitchenCatalog.exchangeGroups?.find(
      (g) => g.id === "base-sections@3",
    );
    expect(now?.types).toEqual(
      expect.arrayContaining([...(was?.types ?? []), ...FLOOR_STANDING]),
    );
  });
});

describe("the tops of the base sections", () => {
  // A test accessory: a 0.2 m box standing on its bottom, which mates with any top.
  const cupCatalog: Catalog = {
    name: "cups",
    connectorKinds: { "cup-bottom": { matesWith: ["top-surface"] } },
    types: [
      {
        id: "cup@1",
        connectors: [
          {
            name: "bottom",
            kind: "cup-bottom",
            frame: { position: [0, 0, 0] },
          },
        ],
        envelope: { size: [0.2, 0.2, 0.2], min: [-0.1, 0, -0.1] },
        behaviours: [{ type: "no-overlap" }],
      },
    ],
  };

  function counter(section = "base-cabinet@2") {
    const editor = createEditor({
      actor: "test",
      modules: [kitchenModule, legsModule],
    });
    expect(editor.install(kitchenCatalog).ok).toBe(true);
    expect(editor.install(cupCatalog).ok).toBe(true);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "base",
        instanceOf: section,
        transform: { position: [1, 0, 2], yaw: Math.PI / 2 },
      }).ok,
    ).toBe(true);
    const cup = (id: string, along: number, up: number, yaw?: number) => {
      editor.dispatch({ type: "CreateEntity", id, instanceOf: "cup@1" });
      return editor.dispatch({
        type: "Connect",
        from: { entity: id, connector: "bottom" },
        to: { entity: "base", connector: "top" },
        along,
        up,
        ...(yaw === undefined ? {} : { yaw }),
      });
    };
    return { editor, cup };
  }

  it("has a level top on the cabinets, the counter in front of the upstand", () => {
    for (const id of ["base-cabinet@2", "drawer-cabinet@2"]) {
      const top = kitchenCatalog.types
        .find((t) => t.id === id)
        ?.connectors?.find((c) => c.name === "top");
      expect(top, id).toMatchObject({
        kind: "top-surface",
        frame: { position: [0, 0.84, 0] },
        surface: {
          direction: [1, 0, 0],
          up: [0, 0, 1],
          ends: [-0.43, 0.43],
          upEnds: [-0.39, 0.45],
        },
      });
    }
  });

  it("has no top on the sink, the stoves, the fridge or the cabinets' first versions", () => {
    for (const type of baseTypes) {
      if (
        [
          "base-cabinet@2",
          "base-cabinet@3",
          "base-cabinet@4",
          "base-cabinet@5",
          "base-cabinet@6",
          "drawer-cabinet@2",
          "drawer-cabinet@3",
          "drawer-cabinet@4",
          "drawer-cabinet@5",
          "drawer-cabinet@6",
        ].includes(type.id)
      )
        continue;
      expect(
        type.connectors?.some((c) => c.surface),
        type.id,
      ).toBeFalsy();
    }
  });

  it("stands a part on the counter, below the upstand, turned with the section", () => {
    const { editor, cup } = counter();
    expect(cup("c", 0.2, -0.3, 0.5).ok).toBe(true);
    // The section faces +x, so along its top runs towards -z and up it towards +x.
    const at = worldTransform(editor.model, "c");
    expect(at.position[0]).toBeCloseTo(0.7, 9);
    expect(at.position[1]).toBeCloseTo(0.84, 9);
    expect(at.position[2]).toBeCloseTo(1.8, 9);
    expect(at.yaw).toBeCloseTo(Math.PI / 2 + 0.5, 9);
  });

  it("keeps parts on the counter apart, and on it", () => {
    const { cup } = counter("drawer-cabinet@2");
    expect(cup("a", 0, 0).ok).toBe(true);
    expect(cup("b", 0.1, 0).ok).toBe(false);
    expect(cup("c", 0.2, 0).ok).toBe(true);
    expect(cup("d", 0, 0.5).ok).toBe(false);
  });
});

describe("the kitchen assets", () => {
  it("has an asset for every section, each fitting its envelope at the bottom centre", () => {
    for (const type of kitchenCatalog.types) {
      const file = assetFor(type.id, "real-time");
      expect(file, type.id).toBeDefined();
      if (!file) continue;
      expect(existsSync(assetPath(file))).toBe(true);
      const { min, max } = bounds(readGlb(readFileSync(assetPath(file))).json);
      const envelope = type.envelope;
      if (!envelope) throw new Error(`${type.id} has no envelope`);
      const low = envelope.min ?? [0, 0, 0];
      for (const k of [0, 1, 2]) {
        expect(Math.abs((min[k] ?? 0) - (low[k] ?? 0))).toBeLessThan(TOLERANCE);
        expect(
          Math.abs((max[k] ?? 0) - ((low[k] ?? 0) + (envelope.size[k] ?? 0))),
        ).toBeLessThan(TOLERANCE);
      }
    }
    expect(assetManifest.map((a) => a.type)).toEqual(SECTIONS);
  });
});

describe("kitchen sections in a room", () => {
  const catalog: Catalog = {
    name: "kitchen-in-a-room",
    ...(kitchenCatalog.rowTypes ? { rowTypes: kitchenCatalog.rowTypes } : {}),
    connectorKinds: {
      ...architectureCatalog.connectorKinds,
      ...kitchenCatalog.connectorKinds,
    },
    types: kitchenCatalog.types,
    ...(kitchenCatalog.exchangeGroups
      ? { exchangeGroups: kitchenCatalog.exchangeGroups }
      : {}),
  };

  function ok(result: ActionResult): Session {
    if (!result.ok) {
      throw new Error(result.violations.map((v) => v.message).join("; "));
    }
    return result.session;
  }

  // A room with a wall 2 m behind its origin, facing +z: its junction with the floor runs
  // along +x from (0, 0, -2).
  function room(): Session {
    let n = 0;
    let session = startSession(catalog, [], {
      actor: "test",
      modules: [architectureModule, kitchenModule, legsModule],
      newId: () => `k${++n}`,
    });
    session = ok(addSpace(session, { id: "kitchen" }));
    return ok(
      addWall(session, {
        space: "kitchen",
        id: "w1",
        through: [0, -2],
        facing: [0, 1],
      }),
    );
  }
  const junction = { entity: "w1~kitchen-floor", connector: JUNCTION };
  const wall = { entity: "w1~kitchen-floor", connector: WALL };

  it("exchanges base sections for base sections only, in their place in the row", () => {
    let session = ok(placeAlong(room(), "base-cabinet@1", junction, 1));
    session = ok(placeAlong(session, "stove@2", junction, 1.86));
    session = ok(placeAlong(session, "hood-modern@1", wall, 1.86));
    const model = session.editor.model;
    expect(exchangesFor(model, "base-cabinet@1")).toContain("sink-cabinet@1");
    expect(exchangesFor(model, "base-cabinet@1")).not.toContain(
      "wall-cabinet@1",
    );
    expect(canExchange(model, ["k1"], "hood-large@1")).toBe(false);
    const sink = exchange(session, ["k1"], "sink-cabinet@1");
    const after = ok(sink);
    const made = sink.ok ? (sink.step.created[0] ?? "") : "";
    expect(runOf(after.editor.model, made)).toEqual([made, "k2"]);
    expect(worldTransform(after.editor.model, made).position[0]).toBeCloseTo(
      1,
      9,
    );
    // The hood stays over the stove exchanged for an electric one.
    const stove = exchange(after, ["k2"], "stove-electric@2");
    const done = ok(stove);
    const electric = stove.ok ? (stove.step.created[0] ?? "") : "";
    expect(hostOf(done.editor.model, "k3")?.host).toBe(electric);
    expect(parentOf(done.editor.model, "k3")).toBeUndefined();
    expect(incomplete(done.editor.model)).toEqual([]);
  });

  it("hangs wall cabinets with their bottom 1.45 m up, over the base sections", () => {
    let session = ok(placeAlong(room(), "sink-cabinet@1", junction, 1));
    session = ok(placeAlong(session, "wall-cabinet@1", wall, 1));
    session = ok(placeAlong(session, "hood-modern@1", wall, 1.86));
    session = ok(placeAlong(session, "wall-cabinet-low@1", wall, 2.72));
    expect(runOf(session.editor.model, "k2")).toEqual(["k2", "k3", "k4"]);
    const at = (id: string) =>
      worldTransform(session.editor.model, id).position.map(
        (v) => Math.round(v * 1e6) / 1e6 + 0,
      );
    expect(at("k2")).toEqual([1, 1.45, -1.78]);
    // Tops aligned at 2.23 m: the hood 0.8 m high, the low cabinet 0.39 m.
    expect(at("k3")).toEqual([1.86, 1.43, -1.715]);
    expect(at("k4")).toEqual([2.72, 1.84, -1.78]);
    // The sink's row and the cabinets' row are apart.
    expect(runOf(session.editor.model, "k1")).toEqual(["k1"]);
  });

  it("lines the newest wall cabinets and a hood on the wall up in one wall row", () => {
    // See "Rows are entities" in the spec, the fifth slice.
    let session = ok(placeAlong(room(), "wall-cabinet@3", wall, 1));
    session = ok(placeAlong(session, "hood-modern@3", wall, 1.86));
    session = ok(placeAlong(session, "wall-cabinet-low@3", wall, 2.72));
    const model = session.editor.model;
    const row = rowOfPart(model, "k1");
    expect(row).toBeDefined();
    expect(["k2", "k3"].map((id) => rowOfPart(model, id))).toEqual([row, row]);
    expect(model.entities.get(row as string)?.components.rowType).toBe(
      "kitchen/wall-row@1",
    );
    expect(incomplete(model)).toEqual([]);
    // The whole row, moved as the row entity, slides along its wall and up it as one.
    const x = (s: Session, id: string) =>
      worldTransform(s.editor.model, id).position;
    const moved = ok(land(session, row as string, [0.5, 0.1, 0]));
    for (const id of ["k1", "k2", "k3"]) {
      expect(x(moved, id)[0]).toBeCloseTo(x(session, id)[0] + 0.5, 6);
      expect(x(moved, id)[1]).toBeCloseTo(x(session, id)[1] + 0.1, 6);
    }
  });

  it("lines a newest wall cabinet up with older ones as one wall row, by its back too", () => {
    // Decided with the owner 20 Dec 2026: a generic row and a catalog's join as one row
    // of the catalog's row type.
    let session = ok(placeAlong(room(), "wall-cabinet@1", wall, 1));
    session = ok(placeAlong(session, "wall-cabinet@1", wall, 1.86));
    session = ok(placeAlong(session, "wall-cabinet@3", wall, 2.72));
    const model = session.editor.model;
    const row = rowOfPart(model, "k3") as string;
    expect(["k1", "k2"].map((id) => rowOfPart(model, id))).toEqual([row, row]);
    expect(model.entities.get(row)?.components.rowType).toBe(
      "kitchen/wall-row@1",
    );
    expect(
      model.entities.get("k3")?.components.mates?.map((m) => m.connector),
    ).toContain("back");
    expect(incomplete(model)).toEqual([]);
    const moved = ok(land(session, row, [0.5, 0, 0]));
    for (const id of ["k1", "k2", "k3"])
      expect(worldTransform(moved.editor.model, id).position[0]).toBeCloseTo(
        worldTransform(model, id).position[0] + 0.5,
        6,
      );
  });

  it("keeps one wall row when an older wall cabinet in it is exchanged for the newest", () => {
    let session = ok(placeAlong(room(), "wall-cabinet@1", wall, 1));
    session = ok(placeAlong(session, "wall-cabinet@1", wall, 1.86));
    session = ok(placeAlong(session, "wall-cabinet@1", wall, 2.72));
    session = ok(exchange(session, ["k2"], "wall-cabinet@3"));
    const model = session.editor.model;
    const parts = [...model.entities.keys()].filter((id) =>
      model.entities.get(id)?.components.instanceOf?.startsWith("wall-cabinet"),
    );
    expect(parts).toHaveLength(3);
    const row = rowOfPart(model, "k1") as string;
    expect(parts.map((id) => rowOfPart(model, id))).toEqual([row, row, row]);
    expect(model.entities.get(row)?.components.rowType).toBe(
      "kitchen/wall-row@1",
    );
    expect(incomplete(model)).toEqual([]);
  });

  it("holds a newest hood over a stove by the stove, apart from the wall row beside it", () => {
    let session = ok(placeAlong(room(), "stove@5", junction, 1));
    session = ok(placeAlong(session, "hood-modern@3", wall, 1.1));
    session = ok(placeAlong(session, "wall-cabinet@3", wall, 1.86));
    const model = session.editor.model;
    // Hung on its stove's line by its `stove` connector instead of its back, the hood is
    // in no row, as the hoods before it.
    expect(hostOf(model, "k2")?.host).toBe("k1");
    expect(rowOfPart(model, "k2")).toBeUndefined();
    // The wall cabinet beside it stands in a wall row of its own.
    const row = rowOfPart(model, "k3") as string;
    expect(model.entities.get(row)?.components.rowType).toBe(
      "kitchen/wall-row@1",
    );
    expect(incomplete(model)).toEqual([]);
  });

  it("holds a hood over a stove, high enough for its hob, and moves it with the stove", () => {
    let session = ok(placeAlong(room(), "stove@2", junction, 1));
    session = ok(placeAlong(session, "hood-modern@1", wall, 1.1));
    session = ok(placeAlong(session, "stove-electric@2", junction, 3));
    session = ok(placeAlong(session, "hood-large@1", wall, 3));
    const at = (id: string) =>
      worldTransform(session.editor.model, id).position.map(
        (v) => Math.round(v * 1e6) / 1e6 + 0,
      );
    // Over the middle of the stove, flat on the wall. With its top at the wall row's
    // 2.23 m, either hood would hang too low, so it goes up to the lowest its stove allows:
    // 75 cm over the gas hob, 65 cm over the electric one.
    expect(at("k2")).toEqual([1, 1.65, -1.715]);
    expect(at("k4")).toEqual([3, 1.55, -1.715]);
    expect(hostOf(session.editor.model, "k2")?.host).toBe("k1");
    expect(parentOf(session.editor.model, "k2")).toBeUndefined();
    expect(incomplete(session.editor.model)).toEqual([]);
    // The stove moved 4 m along its wall, alone in its row, takes its hood with it.
    session = ok(land(session, "k1", [4, 0, 0]));
    expect(at("k2")).toEqual([5, 1.65, -1.715]);
  });

  it("never hangs a hood lower over a stove than its hob allows, but higher where asked", () => {
    let session = ok(placeAlong(room(), "stove-electric@2", junction, 1));
    // Asked for with its top at 2 m, its bottom 1.2 m up: raised to 1.55 m.
    session = ok(placeAlong(session, "hood-modern@1", wall, 1, 2));
    session = ok(placeAlong(session, "stove@2", junction, 3));
    // Asked for with its bottom 1.80 m up: kept there, within the line.
    session = ok(placeAlong(session, "hood-large@1", wall, 3, 2.54));
    const up = (id: string) =>
      Math.round(worldTransform(session.editor.model, id).position[1] * 1e6) /
      1e6;
    expect(up("k2")).toBe(1.55);
    expect(up("k4")).toBe(1.8);
  });

  it("lines a wall cabinet up over the base section below, at the wall row's height", () => {
    let session = ok(placeAlong(room(), "base-cabinet@1", junction, 1));
    session = ok(placeAlong(session, "drawer-cabinet@1", junction, 1.86));
    session = ok(placeAlong(session, "wall-cabinet@1", wall, 1.1));
    // 25 cm off the drawers' middle and 10 cm high: over them, at the row's height.
    session = ok(
      placeAlong(session, "wall-cabinet-double@1", wall, 2.11, 2.33),
    );
    const at = (id: string) =>
      worldTransform(session.editor.model, id).position.map(
        (v) => Math.round(v * 1e6) / 1e6 + 0,
      );
    expect(at("k3")).toEqual([1, 1.45, -1.78]);
    expect(at("k4")[0]).toBe(1.86);
    expect(runOf(session.editor.model, "k4")).toEqual(["k3", "k4"]);
    // Held by the wall, its mates alone place it, with no parent (see "The tree is
    // composition; mates give the place").
    expect(movesWith(session.editor.model, "k4")).toBeUndefined();
    expect(movesWith(session.editor.model, "k1")).toBeUndefined();
    expect(incomplete(session.editor.model)).toEqual([]);
  });

  it("refuses a wall cabinet over the fridge unless it is hung higher", () => {
    const session = ok(placeAlong(room(), "fridge-built-in@1", junction, 1));
    expect(placeAlong(session, "wall-cabinet@1", wall, 1).ok).toBe(false);
    expect(placeAlong(session, "wall-cabinet-low@1", wall, 1).ok).toBe(true);
  });

  it("stands a section against the wall, facing into the room", () => {
    const session = ok(placeAlong(room(), "sink-cabinet@1", junction, 1));
    const at = worldTransform(session.editor.model, "k1");
    expect(at.position[0]).toBeCloseTo(1, 9);
    expect(at.position[2]).toBeCloseTo(-1.55, 9);
    expect(at.yaw).toBeCloseTo(0, 9);
  });

  it("snaps sections together, slides the row and takes an end section out", () => {
    let session = room();
    for (const [type, along] of [
      ["base-cabinet@1", 0],
      ["sink-cabinet@1", 0.9],
      ["stove@1", 1.75],
    ] as const) {
      session = ok(placeAlong(session, type, junction, along));
    }
    expect(runOf(session.editor.model, "k1")).toEqual(["k1", "k2", "k3"]);
    const x = (id: string) =>
      Number(worldTransform(session.editor.model, id).position[0].toFixed(9));
    expect(["k1", "k2", "k3"].map(x)).toEqual([0, 0.86, 1.72]);

    // The whole row selected, moved 1 m along the wall.
    session = ok(
      land(session, "k3", [1, 0, 0], undefined, false, {
        with: runOf(session.editor.model, "k3"),
      }),
    );
    expect(["k1", "k2", "k3"].map(x)).toEqual([1, 1.86, 2.72]);

    // Dragged 1.28 m along the wall, 4 m along its junction.
    session = ok(land(session, "k3", [4 - 2.72, 0, 0]));
    expect(runOf(session.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(["k1", "k2", "k3"].map(x)).toEqual([1, 1.86, 4]);
    expect(worldTransform(session.editor.model, "k3").position[2]).toBeCloseTo(
      -1.55,
      9,
    );
  });

  it("moves the sections with the wall", () => {
    let session = ok(placeAlong(room(), "stove@1", junction, 1));
    session = ok(placeAlong(session, "base-cabinet@1", junction, 1.9));
    const result = session.editor.dispatch({
      type: "SetDomainComponent",
      entity: "w1",
      component: "architecture/plane",
      value: { normal: [0, 0, 1], offset: -3, role: "wall" },
    });
    expect(result.ok).toBe(true);
    expect(worldTransform(session.editor.model, "k2").position[2]).toBeCloseTo(
      -2.55,
      9,
    );
  });

  /**
   * A corner of two walls: w1 2 m behind the origin facing +z, w2 through the origin
   * facing +x, meeting at (0, -2).
   */
  function corner(): Session {
    const session = room();
    return ok(
      addWall(session, {
        space: "kitchen",
        id: "w2",
        through: [0, 0],
        facing: [1, 0],
        meets: "w1",
      }),
    );
  }
  const edge = "w2~w1";

  function send(session: Session, command: Command) {
    const result = session.editor.dispatch(command);
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
  }

  const at = (session: Session, id: string) =>
    worldTransform(session.editor.model, id).position.map(
      (v) => Math.round(v * 1e6) / 1e6 + 0,
    );

  it("stands a corner cabinet in the corner, with a base section beside it on each wall", () => {
    const session = corner();
    const model = () => session.editor.model;
    expect(model().entities.has(edge)).toBe(true);
    send(session, {
      type: "CreateEntity",
      id: "c",
      instanceOf: "corner-cabinet@1",
    });
    send(session, {
      type: "Connect",
      from: { entity: "c", connector: "back" },
      to: { entity: edge, connector: CORNER },
    });
    // Square in the corner, its back to w2 and its right to w1.
    expect(at(session, "c")).toEqual([0.46, 0, -1.54]);
    expect(worldTransform(model(), "c").yaw ?? 0).toBeCloseTo(Math.PI / 2, 9);
    // On w1, facing +z, beside its right; on w2, facing +x, beside its left.
    for (const [id, side, other] of [
      ["a", "left", "right"],
      ["b", "right", "left"],
    ] as const) {
      send(session, { type: "CreateEntity", id, instanceOf: "base-cabinet@4" });
      send(session, {
        type: "Connect",
        from: { entity: id, connector: side },
        to: { entity: "c", connector: other },
      });
    }
    expect(at(session, "a")).toEqual([1.35, 0, -1.55]);
    expect(worldTransform(model(), "a").yaw ?? 0).toBeCloseTo(0, 9);
    expect(at(session, "b")).toEqual([0.45, 0, -0.65]);
    expect(worldTransform(model(), "b").yaw ?? 0).toBeCloseTo(Math.PI / 2, 9);
    // In the corner's row, each stands on its own wall by its back.
    const row = rowOfPart(model(), "c");
    expect(row).toBeDefined();
    for (const [id, wall] of [
      ["a", "w1"],
      ["b", "w2"],
    ] as const) {
      expect(rowOfPart(model(), id)).toBe(row);
      expect(
        model()
          .entities.get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.other,
      ).toEqual({ entity: `${wall}~kitchen-floor`, connector: JUNCTION });
    }
    expect(incomplete(model())).toEqual([]);
  });

  it("hangs a corner wall cabinet up the corner, with a wall cabinet beside it on each wall", () => {
    const session = corner();
    const model = () => session.editor.model;
    send(session, {
      type: "CreateEntity",
      id: "u",
      instanceOf: "wall-corner-cabinet@1",
    });
    send(session, {
      type: "Connect",
      from: { entity: "u", connector: "back" },
      to: { entity: edge, connector: CORNER_EDGE },
      along: 2.23,
    });
    expect(at(session, "u")).toEqual([0.21, 1.45, -1.785]);
    for (const [id, side, other] of [
      ["a", "left", "right"],
      ["b", "right", "left"],
    ] as const) {
      send(session, { type: "CreateEntity", id, instanceOf: "wall-cabinet@3" });
      send(session, {
        type: "Connect",
        from: { entity: id, connector: side },
        to: { entity: "u", connector: other },
      });
    }
    // On w1 past the corner cabinet and the depth of the wall cabinets on w2; on w2 beside it.
    expect(at(session, "a")).toEqual([0.87, 1.45, -1.78]);
    expect(at(session, "b")).toEqual([0.22, 1.45, -1.14]);
    const row = rowOfPart(model(), "u");
    expect(row).toBeDefined();
    for (const [id, wall] of [
      ["a", "w1"],
      ["b", "w2"],
    ] as const) {
      expect(rowOfPart(model(), id)).toBe(row);
      expect(
        model()
          .entities.get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.other,
      ).toEqual({ entity: `${wall}~kitchen-floor`, connector: WALL });
    }
    expect(incomplete(model())).toEqual([]);
  });

  it("slides a part of an L row with the parts towards its open end, opening the seam on the corner's side", () => {
    const session = corner();
    const model = () => session.editor.model;
    send(session, {
      type: "CreateEntity",
      id: "c",
      instanceOf: "corner-cabinet@1",
    });
    send(session, {
      type: "Connect",
      from: { entity: "c", connector: "back" },
      to: { entity: edge, connector: CORNER },
    });
    // On w1: a beside the corner, then d; on w2: b.
    for (const [id, side, other, of] of [
      ["a", "left", "right", "c"],
      ["d", "left", "right", "a"],
      ["b", "right", "left", "c"],
    ] as const) {
      send(session, { type: "CreateEntity", id, instanceOf: "base-cabinet@4" });
      send(session, {
        type: "Connect",
        from: { entity: id, connector: side },
        to: { entity: of, connector: other },
      });
    }
    const mate = (id: string) =>
      model()
        .entities.get(id)
        ?.components.mates?.find((m) => m.connector === "back");
    const line = { entity: "w1~kitchen-floor", connector: JUNCTION };
    const along = mate("a")?.along ?? 0;
    // Towards the corner, it stops against it.
    const towards = session.editor.dispatch({
      type: "Slide",
      from: { entity: "a", connector: "back" },
      to: line,
      along: along - 0.2,
    });
    expect(towards.ok).toBe(false);
    if (!towards.ok)
      expect(towards.violations[0]?.code).toBe("row-held-at-corner");
    // Away from it: a and d go 0.2 m along, a row of their own; the corner and b stay.
    send(session, {
      type: "Slide",
      from: { entity: "a", connector: "back" },
      to: line,
      along: along + 0.2,
    });
    expect(at(session, "a")).toEqual([1.55, 0, -1.55]);
    expect(at(session, "d")).toEqual([2.41, 0, -1.55]);
    expect(at(session, "c")).toEqual([0.46, 0, -1.54]);
    expect(at(session, "b")).toEqual([0.45, 0, -0.65]);
    expect(rowOfPart(model(), "d")).toBe(rowOfPart(model(), "a"));
    expect(rowOfPart(model(), "a")).not.toBe(rowOfPart(model(), "c"));
    expect(rowOfPart(model(), "b")).toBe(rowOfPart(model(), "c"));
    expect(incomplete(model())).toEqual([]);
  });
});
