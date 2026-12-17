import {
  type Catalog,
  type Command,
  type DomainModule,
  parentOf,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import { remove, type Session, startSession } from "../src/index.js";

// A wall's line and a rail along it. Sections 0.6 m wide line up in rows by their sides
// and stand on the wall's line by their backs; a perched section can hold its row on the
// rail instead, which the others cannot.
const catalog: Catalog = {
  name: "delete",
  connectorKinds: {
    back: { matesWith: ["line"] },
    line: { matesWith: ["back"] },
    perch: { matesWith: ["rail"] },
    rail: { matesWith: ["perch"] },
    side: { matesWith: ["side"] },
  },
  types: [
    {
      id: "section@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "perched@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "perch", kind: "perch", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "rail@1",
      connectors: [
        {
          name: "line",
          kind: "rail",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 4] },
        },
      ],
    },
  ],
};

// A room standing in for architecture's: an entity whose child, its floor, is ground.
const FLOOR = "test/floor";
const rooms: DomainModule = {
  name: "test",
  components: { [FLOOR]: () => true },
  place: (model, id) =>
    model.entities.get(id)?.components.ext?.[FLOOR] === undefined
      ? undefined
      : { position: [0, 0, 0] },
  isGround: (model, id) =>
    model.entities.get(id)?.components.ext?.[FLOOR] !== undefined,
};

/** A row a, h, b from 1 m along the rail, held by h, perched in the middle. */
function heldInTheMiddle(): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "rail",
      instanceOf: "rail@1",
      transform: { position: [0, 0, 0] },
    },
    { type: "CreateEntity", id: "a", instanceOf: "section@1" },
    { type: "CreateEntity", id: "h", instanceOf: "perched@1" },
    { type: "CreateEntity", id: "b", instanceOf: "section@1" },
    {
      type: "Connect",
      from: { entity: "h", connector: "perch" },
      to: { entity: "rail", connector: "line" },
      along: 1.6,
    },
    {
      type: "Connect",
      from: { entity: "h", connector: "left" },
      to: { entity: "a", connector: "right" },
    },
    {
      type: "Connect",
      from: { entity: "b", connector: "left" },
      to: { entity: "h", connector: "right" },
    },
  ];
  return startSession(catalog, seed, { actor: "test" });
}

describe("deleting a selection", () => {
  it("deletes a whole row held in its middle by a part none of the others can stand in for", () => {
    // Deleted in the order given, h would leave its row while b was still in it, and
    // hand b a hold b cannot take; the ends go first instead, so no part is left
    // closing up behind another that goes too.
    for (const order of [
      ["a", "h", "b"],
      ["h", "a", "b"],
      ["b", "h", "a"],
    ]) {
      const result = remove(heldInTheMiddle(), order);
      if (!result.ok) throw new Error(JSON.stringify(result.violations));
      expect([...result.session.editor.model.entities.keys()]).toEqual([
        "rail",
      ]);
      // Named in the order selected.
      const named = order.map(
        (id) => `${id === "h" ? "perched" : "section"}@1 ${id}`,
      );
      expect(result.step.label).toBe(
        `Delete ${named[0]}, ${named[1]} and ${named[2]}`,
      );
    }
  });

  it("takes the room away as parent of the rest of a row a part left", () => {
    // A row from before 15 Dec 2026: its parts its room's children, placed by their mates.
    const session = startSession(
      catalog,
      [
        {
          type: "CreateEntity",
          id: "room",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "room-floor",
          parent: "room",
          ext: { [FLOOR]: true },
        },
        {
          type: "CreateEntity",
          id: "rail",
          instanceOf: "rail@1",
          transform: { position: [0, 0, 0] },
        },
        ...["p", "q", "r"].map(
          (id): Command => ({
            type: "CreateEntity",
            id,
            instanceOf: "perched@1",
          }),
        ),
        {
          type: "Connect",
          from: { entity: "p", connector: "perch" },
          to: { entity: "rail", connector: "line" },
          along: 1,
        },
        {
          type: "Connect",
          from: { entity: "q", connector: "left" },
          to: { entity: "p", connector: "right" },
        },
        {
          type: "Connect",
          from: { entity: "r", connector: "left" },
          to: { entity: "q", connector: "right" },
        },
        ...["p", "q", "r"].flatMap((entity): Command[] => [
          { type: "SetParent", entity, parent: "room" },
          { type: "ClearTransform", entity },
        ]),
      ],
      { actor: "test", modules: [rooms] },
    );
    expect(parentOf(session.editor.model, "q")).toBe("room");
    const result = remove(session, "p");
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
    const model = result.session.editor.model;
    expect(parentOf(model, "q")).toBeUndefined();
    expect(parentOf(model, "r")).toBeUndefined();
    // It stands where it stood, now holding the row on the rail.
    expect(worldTransform(model, "q").position[0]).toBeCloseTo(1.6, 9);
  });
});
