import {
  type Catalog,
  type Command,
  type Model,
  parentOf,
  rowOfPart,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  runOf,
  type Session,
  startSession,
} from "../src/index.js";
import { landAlong, landRowAlong } from "./land-along.js";
import { placeAlong } from "./placing.js";

/** What `id` moves with, past the row it is in (see "Rows are entities" in the spec). */
function movesWith(model: Model, id: string): string | undefined {
  const row = rowOfPart(model, id);
  return row === undefined ? parentOf(model, id) : parentOf(model, row);
}

// A wall along x, facing +z: its foot (a line) and its face above it (a surface).
// Sections 0.6 m wide stand on the foot, with a guide line up the wall from the middle
// of their back. Cabinets 0.6 m wide and 0.7 m high hang on the face by the top of their
// back, at 2.2 m unless placed otherwise, with a guide point at the middle of their back.
const catalog: Catalog = {
  name: "guides",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    face: { matesWith: ["hang"] },
    hang: { matesWith: ["face"] },
    side: { matesWith: ["side"] },
    "wall-side": { matesWith: ["wall-side"] },
    guide: { matesWith: ["guided"] },
    guided: { matesWith: ["guide"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 8] },
        },
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 8],
            upEnds: [0, 3],
          },
        },
      ],
    },
    {
      id: "section@1",
      label: "Section",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        {
          name: "above",
          kind: "guide",
          frame: { position: [0, 0, -0.3] },
          line: { direction: [0, 1, 0] },
          snap: true,
        },
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "cabinet@1",
      label: "Cabinet",
      connectors: [
        {
          name: "back",
          kind: "hang",
          frame: { position: [0, 0.7, -0.2] },
          required: true,
        },
        {
          name: "left",
          kind: "wall-side",
          frame: { position: [-0.3, 0.7, 0] },
        },
        {
          name: "right",
          kind: "wall-side",
          frame: { position: [0.3, 0.7, 0] },
        },
        {
          name: "below",
          kind: "guided",
          frame: { position: [0, 0, -0.2] },
          snap: true,
        },
      ],
      envelope: { size: [0.6, 0.7, 0.4], min: [-0.3, 0, -0.2] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right", up: 2.2 },
    },
  ],
};

const face = { entity: "wall", connector: "face" };
const foot = { entity: "wall", connector: "foot" };

function start(): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    },
  ];
  let n = 0;
  return startSession(catalog, seed, {
    actor: "test",
    newId: () => `p${++n}`,
  });
}

function ok(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const at = (session: Session, id: string) =>
  worldTransform(session.editor.model, id).position.map(
    (v) => Math.round(v * 1e6) / 1e6 + 0,
  );

describe("a wall cabinet lined up over a base section by guides", () => {
  it("snaps along the wall over a section within 30 cm, and is not mated to it", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 2.25));
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
    const model = session.editor.model;
    expect(movesWith(model, "p2")).toBeUndefined();
    expect(
      model.entities
        .get("p2")
        ?.components.mates?.some((m) => m.connector === "below"),
    ).toBe(false);
  });

  it("stays where it is put further than 30 cm from a section's middle", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 2.35));
    expect(at(session, "p2")).toEqual([2.35, 1.5, 0.2]);
  });

  it("takes the height of the nearest wall row within 30 cm", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 5));
    session = ok(placeAlong(session, "cabinet@1", face, 2.1, 2.4));
    expect(at(session, "p3")).toEqual([2, 1.5, 0.2]);
    // A row of its own: the other is far along the wall.
    expect(runOf(session.editor.model, "p3")).toEqual(["p3"]);
  });

  it("stays over the section rather than closing a gap to a row", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    // A cabinet whose right side is 15 cm short of the section's left side.
    session = ok(placeAlong(session, "cabinet@1", face, 1.25));
    session = ok(placeAlong(session, "cabinet@1", face, 2.1));
    expect(at(session, "p3")).toEqual([2, 1.5, 0.2]);
    expect(runOf(session.editor.model, "p3")).toEqual(["p3"]);
  });

  it("joins a row whose end it touches once over the section", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 1.4));
    session = ok(placeAlong(session, "cabinet@1", face, 2.2));
    expect(at(session, "p3")).toEqual([2, 1.5, 0.2]);
    expect(runOf(session.editor.model, "p3")).toHaveLength(2);
  });

  it("stays put when the section moves later: only a snap", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 2.1));
    session = ok(landRowAlong(session, "p1", 4));
    expect(at(session, "p1")).toEqual([4, 0, 0.3]);
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
  });

  it("snaps when dragged along, but not when only raised", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "cabinet@1", face, 5));
    session = ok(landAlong(session, "p2", 2.2));
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
    // Raised straight up, it keeps the height asked for, though a row hangs 20 cm lower.
    session = ok(placeAlong(session, "cabinet@1", face, 6));
    session = ok(landRowAlong(session, "p2", 2, undefined, 2.4));
    expect(at(session, "p2")).toEqual([2, 1.7, 0.2]);
  });

  it("steps off its guide in small moves, drawn to the next one within 30 cm", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 2));
    session = ok(placeAlong(session, "section@1", foot, 2.6));
    session = ok(placeAlong(session, "cabinet@1", face, 2));
    // 10 cm at a time, as the arrow keys do: off the first section's guide…
    session = ok(landRowAlong(session, "p3", 2.1));
    expect(at(session, "p3")).toEqual([2.1, 1.5, 0.2]);
    // …and 25 cm short of the next, drawn onto it.
    session = ok(landRowAlong(session, "p3", 2.35));
    expect(at(session, "p3")).toEqual([2.6, 1.5, 0.2]);
  });

  it("snaps a whole row dragged along by its nearest part", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 3));
    session = ok(placeAlong(session, "cabinet@1", face, 0.5));
    session = ok(placeAlong(session, "cabinet@1", face, 1.1));
    expect(runOf(session.editor.model, "p2")).toHaveLength(2);
    // Dragged so the second cabinet is 20 cm short of the section's middle.
    session = ok(landRowAlong(session, "p2", 2.2));
    expect(at(session, "p3")).toEqual([3, 1.5, 0.2]);
    expect(at(session, "p2")).toEqual([2.4, 1.5, 0.2]);
  });
});
