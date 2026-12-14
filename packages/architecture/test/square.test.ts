import { describe, expect, it } from "vitest";
import {
  CLOSE_REACH,
  cornerOf,
  drawStep,
  type FloorPoint,
  squareEnd,
} from "../src/index.js";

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

describe("what a click does while drawing", () => {
  const square: FloorPoint[] = [
    [0, 0],
    [4, 0],
    [4, -3],
    [0, -3],
  ];

  it("ends a square wall where the pointer is along it, or anywhere when free", () => {
    expect(drawStep(square.slice(0, 2), [4.3, -2], false)).toEqual({
      end: [4, -2],
      closes: false,
      joinsLast: false,
    });
    expect(drawStep(square.slice(0, 2), [4.3, -2], true)).toEqual({
      end: [4.3, -2],
      closes: false,
      joinsLast: false,
    });
  });

  it("closes on a click by the first corner, square or not", () => {
    expect(drawStep(square, [0.1, -0.1], false)).toEqual({
      end: [0, 0],
      closes: true,
      joinsLast: false,
    });
    expect(drawStep(square, [0.1, -0.1], true).closes).toBe(true);
  });

  it("closes when the square wall would end by the first corner, though the click is further off", () => {
    // 0.25 m from the first corner, but the square end (0, -0.1) is within reach.
    const pointer: FloorPoint = [0.24, -0.1];
    expect(Math.hypot(...pointer)).toBeGreaterThan(CLOSE_REACH);
    expect(drawStep(square, pointer, false)).toEqual({
      end: [0, 0],
      closes: true,
      joinsLast: false,
    });
    expect(drawStep(square, pointer, true).closes).toBe(false);
  });

  it("joins the last wall to the first when it already runs at the first corner", () => {
    // The fourth wall stopped 25 cm short of the first corner, in line with it.
    const short: FloorPoint[] = [...square.slice(0, 3), [0, -3], [0, -0.25]];
    expect(drawStep(short, [0.05, -0.1], false)).toEqual({
      end: [0, 0],
      closes: true,
      joinsLast: true,
    });
    // Past the first corner, it is not heading there.
    const past: FloorPoint[] = [...square.slice(0, 3), [0, -3], [0, 0.15]];
    expect(drawStep(past, [0.05, 0.1], true).joinsLast).toBe(false);
  });

  it("does not close before two walls exist", () => {
    expect(drawStep(square.slice(0, 2), [0.05, 0], false).closes).toBe(false);
  });
});
