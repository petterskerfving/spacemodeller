import { type Catalog, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  addOptions,
  pickOption,
  place,
  type Session,
  startSession,
} from "../src/index.js";
import { placeAt } from "./placing.js";

// Two tables with a level top 0.75 m up, 1.6 × 0.8 m, measured from their middle, and an
// envelope 0.9 m high (taller than the top, as a kitchen base behind its counter). A vase
// stands on any top by its bottom. A stool has no connectors and stands on the floor.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    top: { matesWith: [] },
    foot: { matesWith: ["top"] },
  },
  types: [
    {
      id: "table@1",
      label: "Table",
      categories: ["table"],
      connectors: [
        {
          name: "top",
          kind: "top",
          frame: { position: [0, 0.75, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 0, 1],
            ends: [-0.8, 0.8],
            upEnds: [-0.4, 0.4],
          },
        },
      ],
      envelope: { size: [1.6, 0.9, 0.8], min: [-0.8, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "desk@1",
      label: "Desk",
      categories: ["table"],
      connectors: [
        {
          name: "top",
          kind: "top",
          frame: { position: [0, 0.75, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 0, 1],
            ends: [-0.8, 0.8],
            upEnds: [-0.4, 0.4],
          },
        },
      ],
      envelope: { size: [1.6, 0.9, 0.8], min: [-0.8, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "vase@1",
      label: "Vase",
      categories: ["accessory"],
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
      envelope: { size: [0.2, 0.3, 0.2], min: [-0.1, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "shelf@1",
      label: "Shelf",
      categories: ["shelf"],
      connectors: [
        {
          name: "top",
          kind: "top",
          frame: { position: [0, 1.2, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 0, 1],
            ends: [-0.3, 0.3],
            upEnds: [-0.2, 0.2],
          },
        },
      ],
      envelope: { size: [0.6, 1.2, 0.4], min: [-0.3, 0, -0.2] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "stool@1",
      label: "Stool",
      categories: ["stool"],
      envelope: { size: [0.4, 0.5, 0.4], min: [-0.2, 0, -0.2] },
    },
  ],
  exchangeGroups: [
    { id: "tables@1", label: "Tables", types: ["table@1", "desk@1"] },
  ],
};

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function codes(result: ActionResult): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

/** Two tables 3 m apart along x, the second turned a quarter anticlockwise. */
function room(): Session {
  let n = 0;
  let session = startSession(catalog, [], {
    actor: "test",
    newId: (type) => `${type.split("@")[0]}-${++n}`,
  });
  session = ok(placeAt(session, "table@1", { position: [0, 0, 0], yaw: 0 }));
  return ok(
    placeAt(session, "table@1", {
      position: [3, 0, 0],
      yaw: Math.PI / 2,
    }),
  );
}

const at = (session: Session, id: string) =>
  worldTransform(session.editor.model, id).position.map(
    (v) => Math.round(v * 1000) / 1000 + 0,
  );

describe("click to add", () => {
  it("offers the middle of each top a vase stands on, each landing once", () => {
    const s = room();
    const options = addOptions(s, "vase@1");
    expect(options.map((o) => o.label)).toEqual([
      "Add Vase 1 onto Table 1",
      "Add Vase 1 onto Table 2",
    ]);
    expect(
      options.map((o) => o.pose.position.map((v) => +v.toFixed(6) + 0)),
    ).toEqual([
      [0, 0.75, 0],
      [3, 0.75, 0],
    ]);
    // Each option is a place the place intent lands it at, asked as it says.
    for (const o of options) {
      const placed = ok(place(s, "vase@1", o.ask));
      const id = placed.steps.at(-1)?.entity as string;
      expect(at(placed, id)).toEqual(at(o.preview, o.entity));
    }
    // Pure: the same session and ask give the same list.
    expect(addOptions(s, "vase@1").map((o) => o.ask)).toEqual(
      options.map((o) => o.ask),
    );
  });

  it("puts the places on what is selected first", () => {
    const s = room();
    const options = addOptions(s, "vase@1", { selection: ["table-2"] });
    expect(options.map((o) => [o.label, o.bySelection])).toEqual([
      ["Add Vase 1 onto Table 2", true],
      ["Add Vase 1 onto Table 1", false],
    ]);
  });

  it("tries beside the middle of a top where something stands there", () => {
    const s = ok(placeAt(room(), "vase@1", { position: [0, 0.75, 0] }));
    const options = addOptions(s, "vase@1");
    expect(options.map((o) => o.label)).toEqual([
      "Add Vase 2 onto Table 1",
      "Add Vase 2 onto Table 2",
    ]);
    // Halfway from the middle towards the top's back edge.
    expect(options[0]?.pose.position[0]).toBeCloseTo(0, 6);
    expect(options[0]?.pose.position[2]).toBeCloseTo(-0.2, 6);
  });

  it("offers a stool beside what is there, or at the origin of an empty model", () => {
    const options = addOptions(room(), "stool@1");
    expect(options.length).toBe(1);
    // Half a metre past the second table's far side (it is turned: 0.4 m from its middle).
    const [x, y, z] = options[0]?.pose.position ?? [];
    expect([x, y, z].map((v) => +(v ?? NaN).toFixed(6) + 0)).toEqual([
      4.1, 0, 0,
    ]);
    const empty = startSession(catalog, [], { actor: "test" });
    expect(addOptions(empty, "stool@1").map((o) => o.pose.position)).toEqual([
      [0, 0, 0],
    ]);
    expect(addOptions(empty, "nothing@1")).toEqual([]);
  });

  it("picks an option by its number, refused where it changed or is not there", () => {
    const s = room();
    const offered = addOptions(s, "vase@1");
    const picked = ok(pickOption(s, "vase@1", 2, {}, offered));
    expect(picked.steps.at(-1)?.label).toBe("Add Vase 1 onto Table 2");
    expect(codes(pickOption(s, "vase@1", 3))).toEqual(["no-such-option"]);
    expect(codes(pickOption(s, "vase@1", 0))).toEqual(["no-such-option"]);
    // Picked again from the same list once the model has changed: the second table's
    // middle is taken, so option 2 is no longer the same place.
    expect(codes(pickOption(picked, "vase@1", 2, {}, offered))).toEqual([
      "options-changed",
    ]);
    // Picked from a list made on the model as it is, it is placed.
    const again = addOptions(picked, "vase@1");
    expect(
      ok(pickOption(picked, "vase@1", 2, {}, again)).steps.at(-1)?.label,
    ).toBe(again[1]?.label);
  });
});
