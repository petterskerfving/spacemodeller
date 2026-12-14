import { describe, expect, it } from "vitest";
import { cornerOf, type FloorPoint, squareEnd } from "../src/index.js";

const round = (p: FloorPoint) => p.map((v) => Math.round(v * 1e9) / 1e9 + 0);

describe("square corners while drawing a room", () => {
  it("leaves the pointer alone before the first corner", () => {
    expect(squareEnd([], [1.3, 0.4])).toEqual([1.3, 0.4]);
  });

  it("runs the first wall along x or z, whichever is nearer", () => {
    expect(squareEnd([[0, 0]], [3, 0.4])).toEqual([3, 0]);
    expect(squareEnd([[1, 1]], [1.2, -2])).toEqual([1, -2]);
  });

  it("turns each later wall 90° from the one before, either way", () => {
    const corners: FloorPoint[] = [
      [0, 0],
      [4, 0],
    ];
    expect(round(squareEnd(corners, [4.5, -3]))).toEqual([4, -3]);
    expect(round(squareEnd(corners, [3.6, 2]))).toEqual([4, 2]);
    expect(
      cornerOf([0, 0], [4, 0], squareEnd(corners, [4.5, -3])),
    ).toBeDefined();
  });

  it("turns square from a wall drawn at an angle", () => {
    const corners: FloorPoint[] = [
      [0, 0],
      [3, 3],
    ];
    const end = squareEnd(corners, [1, 6]);
    // Square to the wall before: the step from its end is across (1, 1).
    expect((end[0] - 3) * 1 + (end[1] - 3) * 1).toBeCloseTo(0, 9);
    expect(round(end)).toEqual([0.5, 5.5]);
  });

  it("lines a corner up with the first one when within 20 cm, so the room closes square", () => {
    const corners: FloorPoint[] = [
      [0, 0],
      [4, 0],
      [4, -3],
    ];
    // Square to the wall before is along x; the first corner is at x = 0.
    expect(round(squareEnd(corners, [0.15, -3.4]))).toEqual([0, -3]);
    expect(round(squareEnd(corners, [0.3, -3.4]))).toEqual([0.3, -3]);
  });

  it("does not line up the second wall, which would end on the first", () => {
    const corners: FloorPoint[] = [
      [0, 0],
      [4, 0],
    ];
    expect(round(squareEnd(corners, [4, -0.1]))).toEqual([4, -0.1]);
  });
});
