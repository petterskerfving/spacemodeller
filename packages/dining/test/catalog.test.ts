import { createEditor } from "@space-model/core";
import { describe, expect, it } from "vitest";
import setsJson from "../catalogs/dining-sets.json" with { type: "json" };
import { diningCatalog, diningData, parseDiningData } from "../src/index.js";

describe("the dining catalog", () => {
  it("installs a table and a chair, each kept apart by no-overlap", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(diningCatalog).ok).toBe(true);
    for (const id of ["table@1", "chair@1"]) {
      const type = editor.model.types.get(id);
      expect(type?.envelope?.min, id).toBeDefined();
      expect(
        type?.behaviours?.map((b) => b.type),
        id,
      ).toEqual(["no-overlap"]);
    }
  });

  it("has its origins at the bottom centre of the envelopes", () => {
    for (const type of diningCatalog.types) {
      const { size, min = [0, 0, 0] } = type.envelope ?? { size: [0, 0, 0] };
      expect(min[1]).toBe(0);
      expect(min[0]).toBeCloseTo(-size[0] / 2, 9);
      expect(min[2]).toBeCloseTo(-size[2] / 2, 9);
    }
  });
});

describe("the dining data", () => {
  const spots = diningData.chairSpots.get("table@1") ?? [];

  it("offers a dining set of the table with a chair at each of its six spots", () => {
    expect(diningData.sets).toEqual([
      {
        id: "dining-set@1",
        label: "Dining set",
        table: "table@1",
        chair: "chair@1",
      },
    ]);
    expect(spots).toHaveLength(6);
  });

  it("puts every chair facing the table", () => {
    for (const spot of spots) {
      // The chair's front (+z) turned by its yaw, as the core turns parts.
      const front = [Math.sin(spot.yaw), 0, Math.cos(spot.yaw)];
      const towardsTable = [-spot.position[0], -spot.position[2]];
      const dot =
        (front[0] ?? 0) * (towardsTable[0] ?? 0) +
        (front[2] ?? 0) * (towardsTable[1] ?? 0);
      expect(dot, JSON.stringify(spot)).toBeGreaterThan(0);
    }
  });

  it("fits the table and all six chairs without overlapping", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(diningCatalog);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "table",
        instanceOf: "table@1",
        transform: { position: [0, 0, 0] },
      }).ok,
    ).toBe(true);
    spots.forEach((spot, i) => {
      const result = editor.dispatch({
        type: "CreateEntity",
        id: `chair-${i}`,
        instanceOf: "chair@1",
        transform: { position: spot.position, yaw: spot.yaw },
      });
      expect(result.ok, `chair ${i}`).toBe(true);
    });
  });

  it("refuses data naming a type the catalog lacks, or a set without spots", () => {
    const bad = (change: (data: typeof setsJson) => void) => {
      const data = structuredClone(setsJson);
      change(data);
      return () => parseDiningData(data, diningCatalog);
    };
    expect(
      bad((d) => {
        (d.sets[0] as { chair: string }).chair = "sofa@1";
      }),
    ).toThrow(
      "dining-sets.sets[0].chair: expected a type in the dining catalog",
    );
    expect(
      bad((d) => {
        (d.sets[0] as { table: string }).table = "chair@1";
      }),
    ).toThrow("dining-sets.sets[0].table: expected a table with chair spots");
    expect(
      bad((d) => {
        (d.tables["table@1"].chairSpots[0] as { yaw: unknown }).yaw = "north";
      }),
    ).toThrow(
      "dining-sets.tables.table@1.chairSpots[0].yaw: expected a number",
    );
  });
});
