// The model inspector (see "Model inspector" in the spec): the parent tree, the components
// and behaviours of an entity, and what it is tied to by mates and groups.

import type { ActionResult, Session } from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import type { BehaviourSpec, Model, Vec3 } from "@space-model/core";
import {
  addOpening,
  addSpace,
  addWall,
  connectDoors,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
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
  treeIds,
} from "../src/inspection.js";
import { startDemoSession } from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The newest installed version of a template, such as `dining-set@3`, or of a type. */
function installed(
  model: Model,
  name: string,
  among: "templates" | "types" = "templates",
): string {
  const id = [...model[among].keys()]
    .filter((t) => t.startsWith(`${name}@`))
    .sort()
    .at(-1);
  if (!id) throw new Error(`${name} is not installed`);
  return id;
}

/** A closed room `w` by `d` with its corner at `at`. */
function box(s: Session, id: string, w: number, d: number, at: Vec3) {
  s = done(addSpace(s, { id, at }));
  const wall = (n: number) => `${id}-w${n}`;
  const walls = [
    { through: [0, 0], facing: [1, 0] },
    { through: [0, 0], facing: [0, 1] },
    { through: [w, 0], facing: [-1, 0] },
    { through: [0, d], facing: [0, -1] },
  ] as const;
  walls.forEach((spec, i) => {
    s = done(
      addWall(s, {
        space: id,
        id: wall(i + 1),
        through: [spec.through[0], spec.through[1]],
        facing: [spec.facing[0], spec.facing[1]],
        ...(i > 0 ? { meets: wall(i) } : {}),
        ...(i === 3 ? { closes: wall(1) } : {}),
      }),
    );
  });
  return s;
}

/**
 * Two rooms connected through a door, a building and a storey made for them, and a dining
 * set standing in the living room.
 */
function house() {
  let s = startDemoSession({ seed: [] });
  s = box(s, "living", 4, 3, [0, 0, 0]);
  s = box(s, "hall", 3, 3, [10, 0, 10]);
  s = done(
    addOpening(s, {
      wall: "living-w4",
      id: "d1",
      along: -2,
      kind: { door: "door@2" },
    }),
  );
  s = done(
    addOpening(s, {
      wall: "hall-w2",
      id: "d2",
      along: 1.5,
      kind: { door: "door@2" },
    }),
  );
  s = done(connectDoors(s, { doors: ["d1", "d2"] }));
  const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
    position: [2, 0, 1.5],
  });
  s = done(placed);
  return { model: s.editor.model, set: placed.ok ? placed.step.entity : "" };
}

/** An empty model with a group nothing gives a behaviour, and `behaviour` attached to it. */
function withPlainGroup(behaviour?: BehaviourSpec) {
  const { editor } = startDemoSession({ seed: [] });
  const sent = editor.dispatchAction({
    label: "Group",
    commands: [
      { type: "CreateEntity", id: "plain" },
      ...(behaviour
        ? [{ type: "AttachBehaviour", entity: "plain", behaviour } as const]
        : []),
    ],
  });
  if (!sent.ok) throw new Error(sent.violations.map((v) => v.message).join());
  return { model: editor.model };
}

const find = (tree: readonly TreeNode[], id: string): TreeNode | undefined => {
  for (const n of tree) {
    if (n.id === id) return n;
    const inner = find(n.children, id);
    if (inner) return inner;
  }
  return undefined;
};

describe("the inspector's tree", () => {
  it("reaches every entity in the model, each once", () => {
    const { model } = house();
    const ids = treeIds(inspectorTree(model));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([...model.entities.keys()].sort());
  });

  it("is the parent tree: what things are made of, down to the set's chairs", () => {
    const { model, set } = house();
    const tree = inspectorTree(model);
    expect(tree.map((n) => n.id)).toContain("building-1");
    const building = find(tree, "building-1");
    expect(building?.children.map((n) => n.id)).toEqual(["storey-1"]);
    const storey = find(tree, "storey-1");
    // The rooms, and the door match, which is drawn nowhere.
    expect(storey?.children.map((n) => n.id).sort()).toEqual([
      "d1~d2",
      "hall",
      "living",
    ]);
    // The set stands in the living room, its articles mated with its floor, but the
    // room does not own it: it is at the top of the tree, its articles its children.
    const room = find(tree, "living");
    expect(room?.children.map((n) => n.id)).not.toContain(set);
    expect(tree.map((n) => n.id)).toContain(set);
    const group = find(tree, set);
    expect(group?.type).toMatch(/^dining-set@/);
    expect(group?.children.length).toBeGreaterThan(0);
    // Its chairs are in its slot group, a level of their own: set → chair → each chair.
    const chairs = group?.children.find((c) => c.id === `${set}.chair`);
    expect(chairs?.children).toHaveLength(6);
    expect(chairs?.children.every((c) => c.type?.startsWith("chair@"))).toBe(
      true,
    );
    expect(
      group?.children.every((c) => c === chairs || c.type !== undefined),
    ).toBe(true);
  });

  it("puts an entity whose parent is not in the model at the top", () => {
    const { model } = house();
    const entities = new Map(model.entities);
    const d1 = entities.get("d1");
    if (!d1) throw new Error("no d1");
    entities.set("d1", {
      ...d1,
      components: { ...d1.components, parent: "gone" },
    });
    const tree = inspectorTree({ ...model, entities });
    expect(tree.map((n) => n.id)).toContain("d1");
  });

  it("opens to an entity through its ancestors, outermost first", () => {
    const { model } = house();
    expect(ancestorsOf(model, "living-w4~living-floor")).toEqual([
      "building-1",
      "storey-1",
      "living",
    ]);
    expect(ancestorsOf(model, "building-1")).toEqual([]);
  });
});

describe("an entity's components", () => {
  it("lists the core's and the domains', each with its value", () => {
    const { model } = house();
    // A door mates its wall, as a kitchen section does.
    const door = componentsOf(model, "d1");
    expect(door.filter((c) => !c.domain).map((c) => c.name)).toEqual(
      expect.arrayContaining(["instanceOf", "mates"]),
    );
    const wall = componentsOf(model, "living-w4");
    const plane = wall.find((c) => c.name === "architecture/plane");
    expect(plane?.domain).toBe(true);
    expect(plane?.value).toMatchObject({ role: "wall" });
    expect(wall.some((c) => c.name === "ext")).toBe(false);
    expect(componentText(plane?.value)).toContain('"role": "wall"');
  });

  it("lists the match of two doors, which is drawn nowhere", () => {
    const { model } = house();
    const match = componentsOf(model, "d1~d2");
    expect(
      match.find((c) => c.name === "architecture/door-match")?.value,
    ).toMatchObject({ doors: ["d1", "d2"] });
  });

  it("is none for an entity not in the model", () => {
    expect(componentsOf(house().model, "nothing")).toEqual([]);
  });
});

describe("an entity's behaviours", () => {
  it("are its type's and its row's for a part in a row, and its row type's for the row", () => {
    const placed = placeAt(
      startDemoSession({ seed: [] }),
      installed(startDemoSession().editor.model, "base-cabinet", "types"),
      { position: [2, 0, 1.5] },
    );
    const model = done(placed).editor.model;
    const part = placed.ok ? placed.step.entity : "";
    const c = model.entities.get(part)?.components;
    const row = c?.parent ?? "";
    const rowType = model.entities.get(row)?.components.rowType;
    expect(rowType).toBeDefined();
    expect(behavioursIn(model, part)).toEqual([
      {
        name: "no-overlap",
        params: { margin: 0 },
        sources: [`type ${c?.instanceOf}`],
      },
      { name: "kitchen/from-corner", sources: [`type ${c?.instanceOf}`] },
      { name: "row-member", sources: [`row type ${rowType}`] },
    ]);
    expect(behavioursIn(model, row)).toEqual([
      { name: "row-group", sources: [`row type ${rowType}`] },
    ]);
  });

  it("are a set's and its slot group's arrangement", () => {
    const { model, set } = house();
    const template = model.entities.get(set)?.components.template;
    expect(behavioursIn(model, set)).toEqual([
      { name: "set", sources: [`template ${template}`] },
    ]);
    const chairs = behavioursIn(model, `${set}.chair`);
    expect(chairs.map((b) => b.sources)).toEqual([["arrangement"]]);
  });

  it("are its domain's rules for the components it holds, each naming the component", () => {
    const { model } = house();
    const sources = ["domain rule architecture/plane"];
    expect(behavioursIn(model, "living-w4")).toEqual([
      { name: "architecture/plane", sources },
      { name: "architecture/walls-clear", sources },
    ]);
  });

  it("names every source of one given in several ways", () => {
    const { model } = withPlainGroup();
    const template = "dining-set@1";
    const plain = model.entities.get("plain");
    if (!plain) throw new Error("no plain");
    const entities = new Map(model.entities).set("plain", {
      ...plain,
      components: {
        ...plain.components,
        template,
        behaviours: [{ type: "set" }],
      },
    });
    expect(behavioursIn({ ...model, entities }, "plain")).toEqual([
      { name: "set", sources: ["own", `template ${template}`] },
    ]);
  });

  it("are its own, with their parameters", () => {
    const { model } = withPlainGroup({ type: "snap-to-grid", pitch: 0.5 });
    expect(behavioursIn(model, "plain")).toEqual([
      {
        name: "snap-to-grid",
        params: { pitch: 0.5, axes: ["x", "z"] },
        sources: ["own"],
      },
    ]);
  });

  it("are one entry where a spec spells out a default its type leaves out", () => {
    const { editor } = startDemoSession({ seed: [] });
    const sent = editor.dispatchAction({
      label: "Chair",
      commands: [
        { type: "CreateEntity", id: "c", instanceOf: "chair@2" },
        {
          type: "AttachBehaviour",
          entity: "c",
          behaviour: { type: "no-overlap", margin: 0 },
        },
      ],
    });
    expect(sent.ok).toBe(true);
    expect(
      behavioursIn(editor.model, "c").filter((b) => b.name === "no-overlap"),
    ).toEqual([
      {
        name: "no-overlap",
        params: { margin: 0 },
        sources: ["type chair@2", "own"],
      },
    ]);
  });

  it("are those known, with what is not said, where a behaviour is unknown", () => {
    const { model } = withPlainGroup({ type: "no-overlap" });
    const plain = model.entities.get("plain");
    if (!plain) throw new Error("no plain");
    const entities = new Map(model.entities).set("plain", {
      ...plain,
      components: {
        ...plain.components,
        behaviours: [{ type: "no-overlap" }, { type: "from-later" }],
      },
    });
    const newer = { ...model, entities };
    expect(behavioursIn(newer, "plain").map((b) => b.name)).toEqual([
      "no-overlap",
    ]);
    expect(
      hooksIn(newer, "plain").find((h) => h.name === "validate")?.behaviours,
    ).toEqual(["no-overlap"]);
    expect(behaviourProblemsIn(newer, "plain")).toEqual([
      "plain: no behaviour from-later is registered",
    ]);
    expect(behaviourProblemsIn(model, "plain")).toEqual([]);
  });

  it("are none for an entity nothing gives one, or not in the model", () => {
    const { model } = withPlainGroup();
    expect(model.entities.has("plain")).toBe(true);
    expect(behavioursIn(model, "plain")).toEqual([]);
    expect(behavioursIn(model, "nothing")).toEqual([]);
  });
});

describe("an entity's hooks", () => {
  const implemented = (model: Model, id: string) =>
    hooksIn(model, id).filter((h) => h.behaviours.length > 0);

  it("are every hook there is, each with the behaviours that implement it", () => {
    const placed = placeAt(
      startDemoSession({ seed: [] }),
      installed(startDemoSession().editor.model, "base-cabinet", "types"),
      { position: [2, 0, 1.5] },
    );
    const model = done(placed).editor.model;
    const part = placed.ok ? placed.step.entity : "";
    expect(hooksIn(model, part)).toEqual([
      { name: "prepare", behaviours: ["row-member"] },
      { name: "adjust", behaviours: ["row-member"] },
      { name: "validate", behaviours: ["no-overlap", "row-member"] },
      { name: "react", behaviours: ["row-member"] },
      { name: "deleted", behaviours: ["row-member"] },
      { name: "transformed", behaviours: ["row-member"] },
      { name: "moved", behaviours: [] },
      { name: "handsUp", behaviours: ["row-member"] },
      { name: "member", behaviours: [] },
      { name: "landing", behaviours: ["row-member"] },
      { name: "offers", behaviours: [] },
      { name: "firstPlace", behaviours: ["kitchen/from-corner"] },
      { name: "exchange", behaviours: [] },
    ]);
  });

  it("are a set's offers only, and a wall's from its domain's rules", () => {
    const { model, set } = house();
    expect(implemented(model, set)).toEqual([
      { name: "offers", behaviours: ["set"] },
    ]);
    expect(hooksIn(model, "living-w4").find((h) => h.name === "moved")).toEqual(
      { name: "moved", behaviours: ["architecture/plane"] },
    );
  });

  it("name a behaviour once, however many times the entity carries it", () => {
    const { model } = withPlainGroup({ type: "no-overlap", margin: 0.1 });
    const plain = model.entities.get("plain");
    if (!plain) throw new Error("no plain");
    const entities = new Map(model.entities).set("plain", {
      ...plain,
      components: { ...plain.components, instanceOf: "chair@2" },
    });
    const twice = { ...model, entities };
    expect(behavioursIn(twice, "plain").map((b) => b.name)).toEqual([
      "no-overlap",
      "no-overlap",
    ]);
    expect(implemented(twice, "plain")).toEqual([
      { name: "validate", behaviours: ["no-overlap"] },
    ]);
  });

  it("are all without a behaviour for an entity that carries none", () => {
    const { model } = withPlainGroup();
    expect(hooksIn(model, "plain")).toHaveLength(13);
    expect(implemented(model, "plain")).toEqual([]);
  });

  it("cover every hook the installed behaviours implement", () => {
    const { model } = withPlainGroup();
    const known = new Set(hooksIn(model, "plain").map((h) => h.name));
    const used = [...(model.behaviours?.values() ?? [])]
      .flatMap((b) => Object.keys(b))
      .filter((k) => k !== "type" && k !== "parse");
    expect(used.filter((k) => !known.has(k))).toEqual([]);
  });
});

describe("what an entity is tied to", () => {
  it("is the other members of its set, and the set", () => {
    const { model, set } = house();
    const members = model.entities.get(set)?.components.members ?? [];
    const first = members[0];
    if (first === undefined) throw new Error("an empty set");
    const related = relatedTo(model, first);
    expect(related.groups).toEqual([
      { group: set, others: members.filter((m) => m !== first) },
    ]);
    const ids = relatedIds(related);
    expect(ids.has(set)).toBe(true);
    expect(ids.has(first)).toBe(false);
  });

  it("is the parts it is mated with, both ways", () => {
    const { model } = house();
    const mated = [...model.entities.values()].filter(
      (e) => (e.components.mates ?? []).length > 0,
    );
    expect(mated.length).toBeGreaterThan(0);
    for (const e of mated) {
      for (const other of relatedTo(model, e.id).mates) {
        expect(relatedTo(model, other).mates).toContain(e.id);
      }
    }
  });

  it("is nothing for an entity alone", () => {
    expect(relatedTo(house().model, "building-1")).toEqual({
      mates: [],
      groups: [],
    });
  });
});
