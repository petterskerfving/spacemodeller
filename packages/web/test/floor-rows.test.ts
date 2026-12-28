// Rows on the floor (see "Sixth slice" under "Rows are entities" in the spec, decided with
// the owner 20 Dec 2026): a part that lines up in rows is in a row once placed on the
// floor, even alone, and every part of a row on the floor stands on it by its bottom.

import {
  type ActionResult,
  formRows,
  remove,
  rowlessRuns,
  type Session,
  unstoodRows,
} from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import {
  type Command,
  createEditor,
  type EntityId,
  type Model,
  partsOfRow,
  rowOfPart,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { domainModules } from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { rotate, shift, startDemoSession } from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The installed version of a type, such as `base-cabinet@4`. */
function installed(model: Model, name: string): string {
  const id = [...model.types.keys()]
    .filter((t) => t.startsWith(`${name}@`))
    .sort()
    .at(-1);
  if (!id) throw new Error(`${name} is not installed`);
  return id;
}

/** `n` base sections placed side by side on the floor from `x`, before a room is drawn. */
function sections(n: number, x = 0, z = 1.5): [Session, EntityId[]] {
  let s = startDemoSession({ seed: [] });
  const type = installed(s.editor.model, "base-cabinet");
  const ids: EntityId[] = [];
  for (let i = 0; i < n; i++) {
    const placed = placeAt(s, type, { position: [x + i * 0.86, 0, z] });
    s = done(placed);
    ids.push(placed.ok ? placed.step.entity : "");
  }
  return [s, ids];
}

const at = (s: Session, id: EntityId): Vec3 =>
  worldTransform(s.editor.model, id).position.map(
    (v) => Math.round(v * 1e6) / 1e6 + 0,
  ) as unknown as Vec3;

/** Whether `id` stands on the floor by its bottom, with no transform of its own. */
function onFloor(s: Session, id: EntityId): boolean {
  const c = s.editor.model.entities.get(id)?.components;
  return (
    c?.transform === undefined &&
    (c?.mates ?? []).some((m) => m.connector === "bottom")
  );
}

/** The parts of `id`'s row from the left, by where they stand along x. */
function rowFrom(s: Session, id: EntityId): EntityId[] {
  const row = rowOfPart(s.editor.model, id) as EntityId;
  return partsOfRow(s.editor.model, row).sort(
    (a, b) => (at(s, a)[0] as number) - (at(s, b)[0] as number),
  );
}

describe("a row on the floor", () => {
  it("is made for a lone section placed on the floor, standing on it by its bottom", () => {
    const [s, [a]] = sections(1);
    const row = rowOfPart(s.editor.model, a as EntityId);
    expect(row).toBeDefined();
    expect(
      s.editor.model.entities.get(row as EntityId)?.components.rowType,
    ).toBe("kitchen/base-row@1");
    expect(onFloor(s, a as EntityId)).toBe(true);
  });

  it("lines sections up side by side as one row, each on the floor by its bottom", () => {
    const [s, ids] = sections(3);
    const row = rowOfPart(s.editor.model, ids[0] as EntityId);
    expect(ids.map((id) => rowOfPart(s.editor.model, id))).toEqual([
      row,
      row,
      row,
    ]);
    for (const id of ids) expect(onFloor(s, id)).toBe(true);
    expect(ids.map((id) => at(s, id)[0])).toEqual([0, 0.86, 1.72]);
  });

  it("closes up behind a section taken out of its middle, which stands alone", () => {
    const [placed, [a, b, c]] = sections(3);
    const s = done(shift(placed, b as EntityId, [0, 0, 2]));
    expect(rowFrom(s, a as EntityId)).toEqual([a, c]);
    expect(at(s, c as EntityId)).toEqual([0.86, 0, 1.5]);
    expect(rowOfPart(s.editor.model, b as EntityId)).toBeDefined();
    expect(rowOfPart(s.editor.model, b as EntityId)).not.toBe(
      rowOfPart(s.editor.model, a as EntityId),
    );
    for (const id of [a, b, c]) expect(onFloor(s, id as EntityId)).toBe(true);
  });

  it("puts a section moved to a seam of another row into it there", () => {
    const [placed, [a, b, c]] = sections(3);
    let s = done(shift(placed, c as EntityId, [0, 0, 2]));
    // Back over the seam between a and b: in between them, the rest opening up.
    s = done(shift(s, c as EntityId, [-1.3, 0, -2]));
    expect(rowFrom(s, a as EntityId)).toEqual([a, c, b]);
    expect([a, c, b].map((id) => at(s, id as EntityId)[0])).toEqual([
      0, 0.86, 1.72,
    ]);
    for (const id of [a, b, c]) expect(onFloor(s, id as EntityId)).toBe(true);
  });

  it("moves as its row entity, every part along with it", () => {
    const [placed, ids] = sections(3);
    const row = rowOfPart(placed.editor.model, ids[0] as EntityId) as EntityId;
    const s = done(shift(placed, row, [0.5, 0, 0.5]));
    expect(ids.map((id) => at(s, id))).toEqual([
      [0.5, 0, 2],
      [1.36, 0, 2],
      [2.22, 0, 2],
    ]);
    expect(rowOfPart(s.editor.model, ids[0] as EntityId)).toBe(row);
    for (const id of ids) expect(onFloor(s, id)).toBe(true);
  });

  it("turns as its row entity, its parts keeping together", () => {
    const [placed, ids] = sections(3);
    const row = rowOfPart(placed.editor.model, ids[0] as EntityId) as EntityId;
    const s = done(rotate(placed, row, Math.PI / 2));
    const [p0, p1, p2] = ids.map((id) => at(s, id)) as [Vec3, Vec3, Vec3];
    // Still 86 cm apart, now along z.
    expect(Math.hypot(p1[0] - p0[0], p1[2] - p0[2])).toBeCloseTo(0.86, 6);
    expect(Math.hypot(p2[0] - p1[0], p2[2] - p1[2])).toBeCloseTo(0.86, 6);
    expect(Math.abs(p2[0] - p0[0])).toBeLessThan(1e-6);
    for (const id of ids) expect(onFloor(s, id)).toBe(true);
  });

  it("closes up behind a section deleted from its middle", () => {
    const [placed, [a, b, c]] = sections(3);
    const s = done(remove(placed, [b as EntityId]));
    expect(rowFrom(s, a as EntityId)).toEqual([a, c]);
    expect(at(s, c as EntityId)).toEqual([0.86, 0, 1.5]);
    for (const id of [a, c]) expect(onFloor(s, id as EntityId)).toBe(true);
  });
});

describe("a run on the floor held by a transform of its own, made before", () => {
  /**
   * Three base sections lined up as a run was before the world had a floor: the first
   * held by a transform of its own, standing on nothing, the others hanging on it by
   * their sides, with no row. Lined up today they would stand on the floor as a row (the
   * owner, 20 Dec 2026), so they are lined up in an editor with no domain modules but the
   * kitchen's, whose behaviours its newest sections carry, where there is no floor to
   * make, and its log is followed, as a model's is when opened.
   */
  function heldByItself(): Session {
    const scene = startDemoSession({ seed: [] });
    const type = installed(scene.editor.model, "base-cabinet");
    const bare = createEditor({
      actor: "web",
      modules: domainModules.filter((m) => m.name === "kitchen"),
    });
    const send = (command: Command) => {
      const result = bare.dispatch(command);
      if (!result.ok) throw new Error(JSON.stringify(result.violations));
    };
    const scened = bare.follow(scene.editor.log);
    if (!scened.ok) throw new Error(JSON.stringify(scened.violations));
    send({
      type: "CreateEntity",
      id: "a",
      instanceOf: type,
      transform: { position: [0, 0, 1.5] },
    });
    for (const [id, prev] of [
      ["b", "a"],
      ["c", "b"],
    ] as const) {
      send({ type: "CreateEntity", id, instanceOf: type });
      send({
        type: "Connect",
        from: { entity: id, connector: "left" },
        to: { entity: prev, connector: "right" },
      });
    }
    const editor = createEditor({ actor: "web", modules: domainModules });
    const followed = editor.follow(bare.log);
    if (!followed.ok) throw new Error(JSON.stringify(followed.violations));
    const s = startDemoSession({ seed: [], editor });
    expect(["a", "b", "c"].map((id) => rowOfPart(s.editor.model, id))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    return s;
  }

  it("gets a row when opened, every part standing on the floor by its bottom, where it was", () => {
    const before = heldByItself();
    const was = ["a", "b", "c"].map((id) => at(before, id));
    expect(rowlessRuns(before.editor.model)).toEqual([["a", "b", "c"]]);
    const s = done(formRows(before));
    const row = rowOfPart(s.editor.model, "a");
    expect(row).toBeDefined();
    expect(["b", "c"].map((id) => rowOfPart(s.editor.model, id))).toEqual([
      row,
      row,
    ]);
    expect(unstoodRows(s.editor.model)).toEqual([]);
    for (const id of ["a", "b", "c"]) expect(onFloor(s, id)).toBe(true);
    expect(["a", "b", "c"].map((id) => at(s, id))).toEqual(was);
  });
});
