// The model inspector (see "Model inspector" in the spec): the parent tree, the components
// of an entity, and what it is tied to by mates and groups.

import type { ActionResult, Session } from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import type { Model, Vec3 } from "@space-model/core";
import {
  addOpening,
  addSpace,
  addWall,
  connectDoors,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  ancestorsOf,
  componentsOf,
  componentText,
  inspectorTree,
  relatedIds,
  relatedTo,
  type TreeNode,
  treeIds,
} from "./inspection.js";
import { startDemoSession } from "./session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The installed version of a template, such as `dining-set@3`. */
function installed(model: Model, name: string): string {
  const id = [...model.templates.keys()]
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
