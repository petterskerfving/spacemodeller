import {
  type ActionResult,
  addOptions,
  type PlaceOption,
  pickOption,
  type Session,
  startSession,
} from "@space-model/authoring";
import { worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { placeOnFloorAt } from "../src/session.js";

// Where click to add puts a kitchen section first (see "A domain chooses the first
// place" under "Click to add" in the spec): a kitchen from a corner and out, a tall unit
// in a corner, and a section without either behaviour as before.

const CABINET = "base-cabinet@6";
const FRIDGE = "fridge-built-in@4";
/** The section before it, which carries neither behaviour. */
const PLAIN = "base-cabinet@5";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A closed room, x from -3 to 3 and z from -2 to 2, with doors on offer. */
function room(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  if (!s.editor.install(architectureCatalog).ok)
    throw new Error("no architecture");
  const wall = (
    id: string,
    through: [number, number],
    facing: [number, number],
    meets?: string,
  ) => {
    s = done(
      addWall(s, {
        space: "room",
        id,
        through,
        facing,
        ...(meets ? { meets } : {}),
      }),
    );
  };
  s = done(addSpace(s, { id: "room" }));
  wall("back", [0, -2], [0, 1]);
  wall("right", [3, 0], [-1, 0], "back");
  wall("front", [0, 2], [0, -1], "right");
  wall("left", [-3, 0], [1, 0], "front");
  return done(
    joinPlanes(s, {
      space: "room",
      planes: ["left", "back"],
      corner: "convex",
    }),
  );
}

/** `types` side by side along the back wall from `x`, 0.86 m apart. */
function along(s: Session, types: readonly string[], x: number): Session {
  return types.reduce(
    (on, type, i) => done(placeOnFloorAt(on, type, [x + i * 0.86, 0, -1.9])),
    s,
  );
}

/** Where an option stands, to the centimetre, and which way it faces in degrees. */
function where(option: PlaceOption | undefined): number[] {
  if (!option) return [];
  const [x, y, z] = option.pose.position.map((v) => Math.round(v * 100) / 100);
  return [
    x ?? 0,
    y ?? 0,
    z ?? 0,
    Math.round((option.pose.yaw * 180) / Math.PI),
  ];
}

describe("a kitchen from a corner", () => {
  it("puts a base section first in a corner of an empty room, the rest as before", () => {
    const s = room();
    const options = addOptions(s, CABINET);
    const [first, ...rest] = options;
    expect(first?.why[0]).toBe("chosen by kitchen/from-corner");
    expect(first?.end).toBe(true);
    // Against the right wall, with its side against the back wall.
    expect(where(first)).toEqual([2.55, 0, -1.57, -90]);
    // The rest are the middles of the walls a section without the behaviour is offered.
    expect(rest.map(where)).toEqual(addOptions(s, PLAIN).map(where));
  });

  it("starts in the corner with the most free wall, a door cutting a wall short", () => {
    // A door on the right wall near the back: the corners of the left wall are freer.
    const nearBack = done(
      addOpening(room(), {
        wall: "right",
        id: "door",
        along: -1,
        kind: { door: "door@2" },
      }),
    );
    expect(where(addOptions(nearBack, CABINET)[0])).toEqual([
      -2.55, 0, -1.57, 90,
    ]);
    const nearFront = done(
      addOpening(room(), {
        wall: "right",
        id: "door",
        along: 1,
        kind: { door: "door@2" },
      }),
    );
    expect(where(addOptions(nearFront, CABINET)[0])).toEqual([
      -2.55, 0, 1.57, 90,
    ]);
  });

  it("grows the kitchen out from a row, as before, once there is one", () => {
    const s = along(room(), [PLAIN, "sink-cabinet@4"], -1);
    const options = addOptions(s, CABINET);
    expect(options.some((o) => o.why.some((w) => w.startsWith("chosen")))).toBe(
      false,
    );
    expect(options.map(where)).toEqual(addOptions(s, PLAIN).map(where));
  });

  it("follows the selection first", () => {
    const s = room();
    const options = addOptions(s, CABINET, { selection: ["back"] });
    expect(options[0]?.bySelection).toBe(true);
    expect(options[0]?.why[0]).toBe("by the selection");
  });
});

describe("a tall unit in a corner", () => {
  it("goes in a corner of an empty room, as a base section does", () => {
    const first = addOptions(room(), FRIDGE)[0];
    expect(first?.why[0]).toBe("chosen by kitchen/in-corner");
    expect(where(first)).toEqual([2.55, 0, -1.57, -90]);
  });

  it("goes at the free end of a row in a corner, though another end ranks first", () => {
    // Two sections ending 0.86 m short of the right wall: the end there is in the corner.
    const s = along(room(), [PLAIN, PLAIN], 0.85);
    const plain = addOptions(s, PLAIN);
    const first = addOptions(s, FRIDGE)[0];
    expect(first?.why[0]).toBe("chosen by kitchen/in-corner");
    expect(where(first)).toEqual([2.57, 0, -1.55, 0]);
    expect(where(plain[0])).not.toEqual(where(first));
  });

  it("goes at the free end of a row nearest a corner, never between two sections", () => {
    const s = along(room(), [PLAIN, "sink-cabinet@4"], -1);
    const first = addOptions(s, FRIDGE)[0];
    expect(first?.why[0]).toBe("chosen by kitchen/in-corner");
    // The row's left end, at -1.43, is nearer the back left corner than its right end.
    expect(where(first)).toEqual([-1.86, 0, -1.55, 0]);
  });
});

describe("the full list", () => {
  it("adds each wall's ends and what the short list leaves out, each with notes", () => {
    const s = room();
    const short = addOptions(s, PLAIN);
    const all = addOptions(s, PLAIN, { all: true });
    expect(short.some((o) => o.end)).toBe(false);
    // The four middles, then both ends of each of the four walls.
    expect(all.slice(0, short.length).map(where)).toEqual(short.map(where));
    expect(all.filter((o) => o.end)).toHaveLength(8);
    for (const o of all.filter((o) => o.end))
      expect(o.why).toContain("against a line's end");
    // A wall cabinet's bare walls, which the short list keeps only with nothing better.
    const hung = addOptions(s, "wall-cabinet@3", { all: true });
    expect(hung.every((o) => o.why.includes("only where nothing better"))).toBe(
      true,
    );
  });

  it("holds every place of the short list, wherever the short search stops early", () => {
    // Places the short search leaves untried, such as bare walls once a row offers
    // better, are tried for the full list but never hide one the short list has.
    const rooms = [
      room(),
      along(room(), [PLAIN, "sink-cabinet@4"], -1),
      along(room(), [PLAIN, PLAIN], 0.85),
    ];
    for (const s of rooms)
      for (const item of [PLAIN, CABINET, FRIDGE, "wall-cabinet@3"]) {
        const all = addOptions(s, item, { all: true }).map(where);
        for (const o of addOptions(s, item))
          expect(all).toContainEqual(where(o));
      }
  });

  it("puts the same place first as the short list, and picks from it", () => {
    const s = room();
    const all = addOptions(s, CABINET, { all: true });
    expect(where(all[0])).toEqual(where(addOptions(s, CABINET)[0]));
    const n = all.findIndex((o) => o.end && !o.why[0]?.startsWith("chosen"));
    const picked = pickOption(s, CABINET, n + 1, { all: true }, all);
    if (!picked.ok) throw new Error("not picked");
    const at = worldTransform(picked.session.editor.model, picked.step.entity);
    expect(at.position.map((v) => Math.round(v * 100) / 100)).toEqual(
      where(all[n]).slice(0, 3),
    );
  });
});
