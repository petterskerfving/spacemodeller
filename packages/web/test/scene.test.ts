import { createEditor } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  boundsOf,
  EMPTY_BOUNDS,
  frameView,
  type PartView,
  parts,
} from "../src/scene.js";

describe("parts", () => {
  it("draws each box from its envelope's min, a corner of the part by default", () => {
    const editor = createEditor({ actor: "test" });
    editor.install({
      name: "test",
      connectorKinds: {},
      types: [
        { id: "crate@1", envelope: { size: [1, 1, 1] } },
        {
          id: "stool@1",
          envelope: { size: [0.4, 0.5, 0.4], min: [-0.2, 0, -0.2] },
        },
      ],
    });
    for (const [id, type] of [
      ["crate", "crate@1"],
      ["stool", "stool@1"],
    ] as const) {
      editor.dispatch({
        type: "CreateEntity",
        id,
        instanceOf: type,
        transform: { position: [0, 0, 0] },
      });
    }
    const byId = new Map(parts(editor.model).map((p) => [p.id, p]));
    expect(byId.get("crate")?.min).toEqual([0, 0, 0]);
    expect(byId.get("stool")?.min).toEqual([-0.2, 0, -0.2]);
  });
});

const part = (
  id: string,
  position: [number, number, number],
  yaw = 0,
): PartView => ({
  id,
  type: "t@1",
  position,
  yaw,
  size: [2, 1, 1],
  min: [-1, 0, -0.5],
});

describe("boundsOf", () => {
  it("spans every part's box, turned by its yaw", () => {
    const b = boundsOf([
      part("a", [0, 0, 0]),
      part("b", [5, 0, 3], Math.PI / 2),
    ]);
    // b, turned a quarter, is 1 wide in x and 2 deep in z.
    expect(b?.min.map((v) => +v.toFixed(9))).toEqual([-1, 0, -0.5]);
    expect(b?.max.map((v) => +v.toFixed(9))).toEqual([5.5, 1, 4]);
  });

  it("counts only the parts asked for, and is undefined for none", () => {
    const all = [part("a", [0, 0, 0]), part("b", [5, 0, 3])];
    expect(boundsOf(all, new Set(["b"]))?.min).toEqual([4, 0, 2.5]);
    expect(boundsOf(all, new Set())).toBeUndefined();
    expect(boundsOf([])).toBeUndefined();
  });
});

describe("frameView", () => {
  it("aims at the middle of the box from the given direction", () => {
    const { target, position, distance } = frameView(
      { min: [0, 0, 0], max: [2, 2, 2] },
      [0, 0, 3],
      40,
      1.5,
    );
    expect(target).toEqual([1, 1, 1]);
    expect(position[0]).toBeCloseTo(1);
    expect(position[2]).toBeCloseTo(1 + distance);
  });

  it("backs off so the box's sphere fits the narrower angle", () => {
    const box = { min: [0, 0, 0] as const, max: [4, 4, 4] as const };
    const wide = frameView(box, [1, 1, 1], 40, 2).distance;
    const tall = frameView(box, [1, 1, 1], 40, 0.5).distance;
    const radius = Math.hypot(4, 4, 4) / 2;
    expect(wide).toBeCloseTo((radius / Math.sin((20 * Math.PI) / 180)) * 1.2);
    expect(tall).toBeGreaterThan(wide);
  });

  it("frames bigger things from further away, and never closer than a minimum", () => {
    const small = frameView(
      { min: [0, 0, 0], max: [0.01, 0.01, 0.01] },
      [0, 0, 1],
      40,
      1,
    );
    const empty = frameView(EMPTY_BOUNDS, [0, 0, 1], 40, 1);
    expect(small.distance).toBeCloseTo(0.6);
    expect(empty.distance).toBeGreaterThan(small.distance);
  });
});
