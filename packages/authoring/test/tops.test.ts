import { type Catalog, type Command, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  act,
  exchange,
  land,
  place,
  remove,
  type Session,
  standingOn,
  standsOnTops,
  startSession,
  topAt,
  topOf,
  transform,
  undo,
} from "../src/index.js";
import { placeAt, placeOnTopAt } from "./placing.js";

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

const top = (entity: string) => ({ entity, connector: "top" });
const at = (session: Session, id: string) =>
  worldTransform(session.editor.model, id);

describe("standing on tops", () => {
  it("knows what stands on tops: what mates with a level surface", () => {
    const { model } = room().editor;
    expect(standsOnTops(model, "vase@1")).toBe(true);
    expect(standsOnTops(model, "stool@1")).toBe(false);
    expect(standsOnTops(model, "table@1")).toBe(false);
  });

  it("places a part on a top, facing the way asked, placed by its mate alone", () => {
    const session = ok(
      placeOnTopAt(
        room(),
        "vase@1",
        { top: top("table-1"), along: 0.5, up: 0.1 },
        0.3,
      ),
    );
    const model = session.editor.model;
    const vase = model.entities.get("vase-3");
    expect(vase?.components.parent).toBeUndefined();
    expect(vase?.components.transform).toBeUndefined();
    expect(topOf(model, "vase-3")).toMatchObject({
      host: "table-1",
      along: 0.5,
      up: 0.1,
      yaw: expect.closeTo(0.3, 9),
    });
    const where = at(session, "vase-3");
    expect(where.position).toEqual([
      expect.closeTo(0.5, 9),
      expect.closeTo(0.75, 9),
      expect.closeTo(0.1, 9),
    ]);
    expect(where.yaw).toBeCloseTo(0.3, 9);
    expect(standingOn(model, "table-1")).toEqual(["vase-3"]);
    expect(session.steps.at(-1)?.label).toBe("Add Vase 1 onto Table 1");
  });

  it("keeps the facing in the world on a turned host", () => {
    const session = ok(
      placeOnTopAt(
        room(),
        "vase@1",
        { top: top("table-2"), along: 0, up: 0 },
        0,
      ),
    );
    expect(at(session, "vase-3").yaw).toBeCloseTo(0, 9);
    expect(topOf(session.editor.model, "vase-3")?.yaw).toBeCloseTo(
      -Math.PI / 2,
      9,
    );
  });

  it("finds the top under a point or a ray, the highest first", () => {
    const { model } = room().editor;
    expect(topAt(model, "vase@1", [0.5, 0, 0.2])).toEqual({
      top: top("table-1"),
      along: expect.closeTo(0.5, 9),
      up: expect.closeTo(0.2, 9),
    });
    // The second table is turned: its along runs towards -z, its up towards +x.
    expect(topAt(model, "vase@1", [3.1, 0, -0.5])).toEqual({
      top: top("table-2"),
      along: expect.closeTo(0.5, 9),
      up: expect.closeTo(0.1, 9),
    });
    expect(topAt(model, "vase@1", [1.5, 0, 0])).toBeUndefined();
  });

  it("moves along its top, and onto another top keeping its facing", () => {
    let session = ok(
      placeOnTopAt(
        room(),
        "vase@1",
        { top: top("table-1"), along: 0.5, up: 0 },
        0.2,
      ),
    );
    session = ok(land(session, "vase-3", [0.2, 0, 0.1]));
    expect(topOf(session.editor.model, "vase-3")).toMatchObject({
      along: expect.closeTo(0.7, 9),
      up: expect.closeTo(0.1, 9),
      yaw: expect.closeTo(0.2, 9),
    });
    expect(session.steps.at(-1)?.commands.map((c) => c.type)).toEqual([
      "Slide",
    ]);
    // Across the gap onto the second table, still with no parent.
    session = ok(land(session, "vase-3", [2.3, 0, -0.1]));
    const model = session.editor.model;
    expect(topOf(model, "vase-3")?.host).toBe("table-2");
    expect(model.entities.get("vase-3")?.components.parent).toBeUndefined();
    expect(model.entities.get("vase-3")?.components.transform).toBeUndefined();
    expect(standingOn(model, "table-1")).toEqual([]);
    const where = at(session, "vase-3");
    expect(where.position[0]).toBeCloseTo(3, 9);
    expect(where.position[2]).toBeCloseTo(0, 9);
    expect(where.yaw).toBeCloseTo(0.2, 9);
  });

  it("stays at the edge of its top pulled off it, needing nothing", () => {
    // Its bottom is optional, as an older accessory's: it stands on the closest top
    // wherever it is moved, at the place on it closest to where it is asked (the owner,
    // 17 Dec 2026), never floating off the tops.
    const session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.7,
        up: 0,
      }),
    );
    const moved = ok(land(session, "vase-3", [0.3, 0, 0.6]));
    expect(topOf(moved.editor.model, "vase-3")).toMatchObject({
      host: "table-1",
      along: expect.closeTo(0.8, 9),
      up: expect.closeTo(0.4, 9),
    });
    expect(moved.steps.at(-1)?.commands.map((c) => c.type)).toEqual(["Slide"]);
  });

  it("goes onto the closest top in any direction, a higher one too", () => {
    // A shelf whose top is 1.2 m up stands between the tables: moved off the first table
    // towards it, the vase goes onto the shelf, nearer than either table's top.
    let session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.7,
        up: 0,
      }),
    );
    session = ok(placeAt(session, "shelf@1", { position: [2, 0, 0], yaw: 0 }));
    session = ok(land(session, "vase-3", [1.2, 0, 0]));
    expect(topOf(session.editor.model, "vase-3")).toMatchObject({
      host: "shelf-4",
      along: expect.closeTo(-0.1, 9),
    });
    expect(at(session, "vase-3").position[1]).toBeCloseTo(1.2, 9);
  });

  it("leaves its host as its parent once on another top, as models before 15 Dec had it", () => {
    let session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.5,
        up: 0,
      }),
    );
    // The host as its parent, as an accessory was placed on 14 Dec 2026.
    session = ok(
      act(session, (editor) => {
        const command: Command = {
          type: "SetParent",
          entity: "vase-3",
          parent: "table-1",
        };
        const result = editor.dispatch(command);
        return result.ok
          ? { ok: true, commands: [command], label: "Parent", entity: "vase-3" }
          : result;
      }),
    );
    // Along its own top it keeps it.
    session = ok(land(session, "vase-3", [0.1, 0, 0]));
    expect(session.editor.model.entities.get("vase-3")?.components.parent).toBe(
      "table-1",
    );
    session = ok(land(session, "vase-3", [2.4, 0, 0]));
    const model = session.editor.model;
    expect(topOf(model, "vase-3")?.host).toBe("table-2");
    expect(model.entities.get("vase-3")?.components.parent).toBeUndefined();
    expect(model.entities.get("vase-3")?.components.transform).toBeUndefined();
    // Moving the table it left no longer takes it along.
    session = ok(land(session, "table-1", [0, 0, 2]));
    expect(at(session, "vase-3").position[0]).toBeCloseTo(3, 9);
    expect(at(session, "vase-3").position[2]).toBeCloseTo(0, 9);
    expect(topOf(session.editor.model, "vase-3")?.host).toBe("table-2");
  });

  it("stays where it is at the edge pulled further off, with no other top nearer", () => {
    let session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.8,
        up: 0,
      }),
    );
    session = ok(remove(session, "table-2"));
    const stays = land(session, "vase-3", [5, 0, 0]);
    expect(codes(stays)).toEqual(["in-place"]);
    // It needs nothing, only stands on something, and is told so.
    expect(stays.ok ? "" : stays.violations[0]?.message).toBe(
      "Vase 1 stays where it is: there is nothing nearer to stand on",
    );
  });

  it("turns on its top, and with its host", () => {
    let session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.5,
        up: 0,
      }),
    );
    session = ok(transform(session, "vase-3", { turn: 0.25 }));
    session = ok(transform(session, "vase-3", { turn: 0.25 }));
    expect(topOf(session.editor.model, "vase-3")?.yaw).toBeCloseTo(0.5, 9);
    expect(session.steps.at(-1)?.label).toBe("Turn Vase 1");
    // Turning the table carries the vase round, keeping its yaw on the top.
    session = ok(transform(session, "table-1", { turn: Math.PI / 2 }));
    const where = at(session, "vase-3");
    expect(where.position[0]).toBeCloseTo(0, 9);
    expect(where.position[2]).toBeCloseTo(-0.5, 9);
    expect(where.yaw).toBeCloseTo(Math.PI / 2 + 0.5, 9);
  });

  it("keeps parts on a top apart, one asked where another stands landing clear of it", () => {
    const session = ok(
      placeOnTopAt(room(), "vase@1", { top: top("table-1"), along: 0, up: 0 }),
    );
    // As a moved one lands: on the nearest place on a top where nothing is in the way.
    const second = ok(
      placeOnTopAt(session, "vase@1", {
        top: top("table-1"),
        along: 0.1,
        up: 0,
      }),
    );
    expect(second.steps.at(-1)?.label).toBe("Add Vase 2 onto Table 2");
    expect(standingOn(second.editor.model, "table-1")).toEqual(["vase-3"]);
  });

  it("deletes what stands on a part with it, as one step undo takes back", () => {
    let session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.5,
        up: 0,
      }),
    );
    session = ok(
      placeOnTopAt(session, "vase@1", {
        top: top("table-1"),
        along: -0.5,
        up: 0,
      }),
    );
    const removed = remove(session, "table-1");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const model = removed.session.editor.model;
    for (const id of ["table-1", "vase-3", "vase-4"])
      expect(model.entities.has(id)).toBe(false);
    expect(removed.step.label).toBe(
      "Delete Table 1 and the 2 things standing on it",
    );
    const back = undo(removed.session).editor.model;
    expect(topOf(back, "vase-4")?.host).toBe("table-1");
  });

  it("refuses to exchange a part with things on it, for now", () => {
    const session = ok(
      placeOnTopAt(room(), "vase@1", {
        top: top("table-1"),
        along: 0.5,
        up: 0,
      }),
    );
    expect(codes(exchange(session, ["table-1"], "desk@1"))).toEqual([
      "has-parts-on-top",
    ]);
    expect(exchange(session, ["table-2"], "desk@1").ok).toBe(true);
  });

  it("stands what does not stand on tops on the floor, asked on a top", () => {
    const placed = ok(placeAt(room(), "stool@1", { position: [0, 0.75, 0] }));
    const stool = placed.steps.at(-1)?.entity ?? "";
    expect(topOf(placed.editor.model, stool)).toBeUndefined();
    expect(standingOn(placed.editor.model, "table-1")).toEqual([]);
  });
});

describe("placing by the place intent", () => {
  /** Looking straight down at a point from 5 m up. */
  const down = (x: number, z: number) => ({
    origin: [x, 5, z] as const,
    direction: [0, -1, 0] as const,
  });

  it("stands a vase where the ray first meets a top, in whole steps along it", () => {
    // Decided with the owner 18 Dec 2026: the client gives the pointer's ray, and the
    // item goes where it first meets a surface it can stand by.
    const s = ok(
      place(room(), "vase@1", { aim: down(0.304, 0.117), step: 0.01 }),
    );
    const id = s.steps.at(-1)?.entity as string;
    expect(s.steps.at(-1)?.label).toBe("Add Vase 1 onto Table 1");
    expect(topOf(s.editor.model, id)?.host).toBe("table-1");
    const p = worldTransform(s.editor.model, id).position;
    expect(p[0]).toBeCloseTo(0.3, 9);
    expect(p[1]).toBeCloseTo(0.75, 9);
    expect(p[2]).toBeCloseTo(0.12, 9);
    // On the turned table, the steps are along its own top.
    const turned = ok(
      place(room(), "vase@1", { aim: down(3.104, 0.204), step: 0.1 }),
    );
    const t = worldTransform(turned.editor.model, "vase-3").position;
    expect(t[0]).toBeCloseTo(3.1, 9);
    expect(t[2]).toBeCloseTo(0.2, 9);
  });

  it("takes the point where the ray meets no top, and refuses with neither", () => {
    // Pointed past every top, it is asked at the point given, and stands on the nearest
    // top it can, as a moved one would.
    const s = ok(
      place(room(), "vase@1", { at: [1.2, 0, 0], aim: down(1.2, 0) }),
    );
    expect(topOf(s.editor.model, "vase-3")?.host).toBe("table-1");
    expect(codes(place(room(), "vase@1", { aim: down(1.2, 0) }))).toEqual([
      "nowhere-asked",
    ]);
    expect(codes(place(room(), "sofa@1", { at: [0, 0, 0] }))).toEqual([
      "unknown-type",
    ]);
  });

  it("puts a part that stands by nothing where asked, facing as asked", () => {
    const s = ok(place(room(), "stool@1", { at: [1.5, 0, 1], yaw: 0.5 }));
    expect(worldTransform(s.editor.model, "stool-3")).toEqual({
      position: [1.5, 0, 1],
      yaw: 0.5,
    });
  });
});
