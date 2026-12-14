import type { Catalog, Command } from "@space-model/core";
import { worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  lineMatesOf,
  move,
  nearestAlong,
  openConnectors,
  slide,
  startSession,
  undo,
} from "../src/index.js";

// A 2 m rail along x, 1 m up, turned a quarter so it runs along -z; hooks hang on it by
// their back, 0.1 m behind their origin, and may not overlap.
const catalog: Catalog = {
  name: "rails",
  connectorKinds: {
    track: { matesWith: ["hook"] },
    hook: { matesWith: ["track"] },
  },
  types: [
    {
      id: "rail@1",
      label: "Rail",
      connectors: [
        {
          name: "track",
          kind: "track",
          frame: { position: [0, 1, 0] },
          line: { direction: [1, 0, 0], length: 2 },
        },
      ],
    },
    {
      id: "hook@1",
      label: "Hook",
      connectors: [
        { name: "back", kind: "hook", frame: { position: [0, 0, -0.1] } },
      ],
      envelope: { size: [0.4, 0.3, 0.2], min: [-0.2, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

const hang = (id: string, along: number): Command[] => [
  { type: "CreateEntity", id, label: id, instanceOf: "hook@1" },
  {
    type: "Connect",
    from: { entity: id, connector: "back" },
    to: { entity: "rail", connector: "track" },
    along,
  },
];

const seed: Command[] = [
  {
    type: "CreateEntity",
    id: "rail",
    instanceOf: "rail@1",
    transform: { position: [5, 0, 5], yaw: Math.PI / 2 },
  },
  ...hang("A", 0.5),
  ...hang("B", 1.5),
  {
    type: "CreateEntity",
    id: "loose",
    instanceOf: "hook@1",
    transform: { position: [9, 0, 9] },
  },
];

const start = () => startSession(catalog, seed, { actor: "test" });

describe("lines in the authoring layer", () => {
  it("finds a part's mate with a line", () => {
    const { editor } = start();
    expect(lineMatesOf(editor.model, "A")).toEqual([
      {
        part: { entity: "A", connector: "back" },
        line: { entity: "rail", connector: "track" },
        along: 0.5,
        length: 2,
        span: [0, 2],
      },
    ]);
    expect(lineMatesOf(editor.model, "loose")).toEqual([]);
  });

  it("finds the place along the line nearest a point, within its ends", () => {
    const { editor } = start();
    const [mate] = lineMatesOf(editor.model, "A");
    if (!mate) throw new Error("no mate");
    // The turned rail starts at (5, 1, 5) and runs along -z.
    expect(nearestAlong(editor.model, mate, [5.3, 0.2, 4.2])).toBeCloseTo(
      0.8,
      9,
    );
    expect(nearestAlong(editor.model, mate, [5, 1, 9])).toBe(0);
    expect(nearestAlong(editor.model, mate, [5, 1, 0])).toBe(2);
  });

  it("slides a part along its line as one step, and undoes it", () => {
    const session = start();
    const result = slide(session, "A", 0.9);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step.label).toBe("Slide A");
    expect(result.step.commands).toEqual([
      {
        type: "Slide",
        from: { entity: "A", connector: "back" },
        to: { entity: "rail", connector: "track" },
        along: 0.9,
      },
    ]);
    const moved = worldTransform(result.session.editor.model, "A").position;
    expect(moved[2]).toBeCloseTo(5 - 0.9, 9);

    const back = undo(result.session);
    expect(worldTransform(back.editor.model, "A").position[2]).toBeCloseTo(
      4.5,
      9,
    );
  });

  it("refuses sliding into another part, leaving the session as it was", () => {
    const session = start();
    const result = slide(session, "A", 1.3);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations.map((v) => v.code)).toContain("parts-overlap");
    expect(session.steps).toHaveLength(0);
  });

  it("refuses a part mated with no line", () => {
    const result = slide(start(), "loose", 1);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations.map((v) => v.code)).toEqual(["no-line"]);
  });

  it("leaves lines out of the open connectors offered for attaching", () => {
    const { editor } = start();
    expect(
      openConnectors(editor.model).some((p) => p.ref.connector === "track"),
    ).toBe(false);
  });

  it("takes what hangs on a line along when the line is moved", () => {
    const result = move(start(), "rail", {
      position: [7, 0, 5],
      yaw: Math.PI / 2,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step.commands.some((c) => c.type === "Disconnect")).toBe(
      false,
    );
    const model = result.session.editor.model;
    expect(lineMatesOf(model, "A")[0]?.along).toBe(0.5);
    const placed = worldTransform(model, "A").position;
    expect(placed[0]).toBeCloseTo(7.1, 9);
    expect(placed[2]).toBeCloseTo(4.5, 9);
  });

  it("still takes a part off its line when the part itself is moved", () => {
    const result = move(start(), "A", { position: [9, 0, 7] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(lineMatesOf(result.session.editor.model, "A")).toEqual([]);
  });
});
