import {
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
} from "@space-model/architecture";
import {
  type ActionResult,
  addOptions,
  exchange,
  place,
  remove,
  type Session,
  startSession,
  transform,
  undo,
} from "@space-model/authoring";
import {
  billOfMaterials,
  type Catalog,
  type EntityId,
  incomplete,
  partsOfRow,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { legsCatalog, legsModule, legsOf } from "@space-model/legs";
import { describe, expect, it } from "vitest";
import { kitchenCatalog, kitchenModule } from "../src/index.js";

const CABINET = "wall-cabinet@3";
const DOUBLE = "wall-cabinet-double@3";
const LOW = "wall-cabinet-low@3";
const BASE = "base-cabinet@6";
const LEG = "leg-15@1";
const SHORT = "leg-10@1";
const MODULES = [architectureModule, kitchenModule, legsModule];
const CATALOGS: readonly Catalog[] = [
  architectureCatalog,
  kitchenCatalog,
  legsCatalog,
];

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

const codes = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

/** An empty model with the kitchen and the legs installed. */
function empty(): Session {
  const [first, ...rest] = CATALOGS as [Catalog, ...Catalog[]];
  const session = startSession(first, [], { actor: "test", modules: MODULES });
  for (const catalog of rest)
    if (!session.editor.install(catalog).ok) throw new Error(catalog.name);
  return session;
}

/** A room with one wall, 2 m behind the origin and facing +z. */
function room(): Session {
  return done(
    addWall(done(addSpace(empty(), { id: "room" })), {
      space: "room",
      id: "w",
      through: [0, -2],
      facing: [0, 1],
    }),
  );
}

/** `type` put with its underside at `y`, `x` along the wall: its id and the session. */
function put(
  session: Session,
  type: string,
  x: number,
  y = 0,
): { s: Session; id: EntityId } {
  const placed = place(session, type, { at: [x, y, -1.6] });
  return { s: done(placed), id: placed.ok ? placed.step.entity : "" };
}

/** `types` standing side by side from x = 0, and their ids. */
function row(types: readonly string[], start = room()) {
  const ids: EntityId[] = [];
  let s = start;
  types.forEach((type, i) => {
    const placed = put(s, type, i * 0.86);
    s = placed.s;
    ids.push(placed.id);
  });
  return { s, ids };
}

const at = (s: Session, id: EntityId) =>
  worldTransform(s.editor.model, id).position.map(
    (v) => Math.round(v * 1e4) / 1e4 + 0,
  );
const rowOf = (s: Session, id: EntityId) =>
  s.editor.model.entities.get(id)?.components.parent ?? "";
const typeOf = (s: Session, id: EntityId) =>
  s.editor.model.entities.get(id)?.components.instanceOf;
/** Every leg in the model. */
const legs = (s: Session) =>
  [...s.editor.model.entities.keys()].filter((id) =>
    typeOf(s, id)?.startsWith("leg-"),
  );
/** How many legs hang under `id` itself. */
const under = (s: Session, id: EntityId) =>
  (s.editor.model.entities.get(id)?.components.mates ?? []).filter((m) =>
    m.connector.startsWith("leg-"),
  ).length;
const mates = (s: Session, id: EntityId) =>
  (s.editor.model.entities.get(id)?.components.mates ?? [])
    .map((m) => m.connector)
    .filter((c) => !c.startsWith("leg-"))
    .sort();
const move = (s: Session, id: EntityId, by: Vec3) => transform(s, id, { by });

describe("a wall cabinet on the floor", () => {
  it("stands on four legs of 15 cm, in a row of base sections, its back at the wall", () => {
    const { s, id } = put(room(), CABINET, 0);
    expect(at(s, id)).toEqual([0, 0.15, -1.78]);
    expect(mates(s, id)).toEqual(["foot-back"]);
    const own = rowOf(s, id);
    expect(s.editor.model.entities.get(own)?.components.rowType).toBe(
      "kitchen/base-row@1",
    );
    // The row owns them, and they are not parts lined up in it.
    expect(legs(s)).toHaveLength(4);
    expect(legsOf(s.editor.model, own).sort()).toEqual(legs(s).sort());
    expect(partsOfRow(s.editor.model, own)).toEqual([id]);
    for (const leg of legs(s)) {
      expect(rowOf(s, leg)).toBe(own);
      expect(typeOf(s, leg)).toBe(LEG);
      expect(at(s, leg)[1]).toBe(0);
    }
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("stands on legs with no room drawn too", () => {
    const { s, id } = put(empty(), CABINET, 0);
    expect(at(s, id)).toEqual([0, 0.15, -1.6]);
    expect(mates(s, id)).toEqual(["foot-bottom"]);
    expect(legs(s)).toHaveLength(4);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("puts the legs in the bill of materials", () => {
    const { s } = row([CABINET, DOUBLE]);
    const line = billOfMaterials(s.editor.model).find((l) => l.type === LEG);
    expect(line?.count).toBe(6);
  });

  it("shares the legs in a seam: 4 under one, 6 under two and 8 under three", () => {
    for (const [types, count] of [
      [[CABINET], 4],
      [[CABINET, DOUBLE], 6],
      [[CABINET, DOUBLE, LOW], 8],
    ] as const) {
      const { s, ids } = row(types);
      expect(legs(s)).toHaveLength(count);
      expect(new Set(ids.map((id) => rowOf(s, id))).size).toBe(1);
    }
    // Centred under the seam, the others just inside the corners.
    const { s } = row([CABINET, DOUBLE]);
    const xs = [...new Set(legs(s).map((l) => at(s, l)[0]))];
    expect(xs.sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([-0.4, 0.43, 1.26]);
  });

  it("has four of its own between base sections, which make room for it", () => {
    const { s, ids } = row([BASE, BASE]);
    const { s: after, id } = put(s, CABINET, 0.43);
    expect(under(after, id)).toBe(4);
    expect(legs(after)).toHaveLength(4);
    const xs = [ids[0], id, ids[1]].map((p) => at(after, p ?? "")[0]);
    expect(xs).toEqual([0, 0.86, 1.72]);
    // Taken away, the row closes up and the legs go with it.
    const closed = done(remove(after, id));
    expect(legs(closed)).toEqual([]);
    expect(at(closed, ids[1] ?? "")[0]).toBe(0.86);
  });

  it("gives back a shared leg where a base section comes between two", () => {
    const { s, ids } = row([CABINET, CABINET]);
    const { s: after } = put(s, BASE, 0.43);
    expect(ids.map((id) => under(after, id))).toEqual([4, 4]);
    expect(at(after, ids[1] ?? "")[0]).toBe(1.72);
  });

  it("keeps a valid set as any of three is deleted, exchanged or taken along the wall", () => {
    const { s, ids } = row([CABINET, DOUBLE, LOW]);
    for (const id of ids) {
      const without = done(remove(s, id));
      expect(legs(without)).toHaveLength(6);
      const other = typeOf(s, id) === CABINET ? DOUBLE : CABINET;
      expect(legs(done(exchange(s, [id], other)))).toHaveLength(8);
    }
    const apart = done(move(s, ids[2] ?? "", [1.5, 0, 0]));
    expect(legs(apart)).toHaveLength(10);
    expect(rowOf(apart, ids[2] ?? "")).not.toBe(rowOf(apart, ids[0] ?? ""));
    for (const leg of legs(apart)) expect(at(apart, leg)[1]).toBe(0);
  });
});

describe("swapping legs", () => {
  it("swaps every leg in the row with one, its units dropping with them", () => {
    const { s, ids } = row([CABINET, BASE, DOUBLE, LOW]);
    const leg = legs(s)[0] ?? "";
    const after = done(exchange(s, [leg], SHORT));
    expect(legs(after)).toHaveLength(legs(s).length);
    expect(new Set(legs(after).map((l) => typeOf(after, l)))).toEqual(
      new Set([SHORT]),
    );
    expect(ids.map((id) => at(after, id)[1])).toEqual([0.1, 0, 0.1, 0.1]);
    for (const l of legs(after)) expect(at(after, l)[1]).toBe(0);
    // All chosen together come to the same.
    const all = done(exchange(s, legs(s), SHORT));
    expect(legs(all)).toHaveLength(legs(s).length);
    // As one step.
    expect(after.steps.length).toBe(s.steps.length + 1);
  });

  it("gives what joins a row the legs the row has", () => {
    const { s } = row([CABINET]);
    const short = done(exchange(s, [legs(s)[0] ?? ""], SHORT));
    const { s: joined, id } = put(short, CABINET, 0.86);
    expect(legs(joined)).toHaveLength(6);
    expect(at(joined, id)[1]).toBe(0.1);
    // Taken along the wall it keeps them.
    const apart = done(move(joined, id, [1.5, 0, 0]));
    expect(at(apart, id)[1]).toBe(0.1);
  });

  it("never lets a leg be deleted from under a unit", () => {
    const { s } = row([CABINET, CABINET]);
    for (const leg of legs(s))
      expect(codes(remove(s, leg))).toEqual(["leg-needed"]);
  });
});

describe("moving a leg", () => {
  it("never takes one out from under a unit", () => {
    for (const start of [room(), empty()]) {
      const { s } = row([CABINET, CABINET], start);
      for (const leg of legs(s))
        for (const by of [
          [1, 0, 0],
          [0, 0, 1.5],
          [0.05, 0, 0],
          [0, 0.5, 0],
        ] as Vec3[]) {
          expect(codes(move(s, leg, by))).toEqual(["nowhere-to-mate"]);
        }
    }
  });
});

describe("a leg put in by itself", () => {
  /** A leg of `type`, not placed, and its top connected at `mount` of `unit`. */
  function connect(s: Session, type: string, unit: EntityId, mount: string) {
    const editor = s.editor.fork();
    expect(
      editor.dispatch({ type: "CreateEntity", id: "new", instanceOf: type }).ok,
    ).toBe(true);
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "new", connector: "top" },
      to: { entity: unit, connector: mount },
    });
    return { result, s: { ...s, editor } };
  }

  it("is refused from the palette, with a unit near or without", () => {
    for (const s of [room(), row([CABINET, CABINET]).s])
      for (const at of [
        [0.43, 0, -1.6],
        [0.46, 0, -1.4],
        [0.6, 0, -0.5],
      ] as Vec3[])
        expect(codes(place(s, LEG, { at }))).toEqual(["nowhere-to-mate"]);
  });

  it("takes the place of the one there, the row following one of the other height", () => {
    const { s, ids } = row([CABINET, CABINET]);
    for (const type of [LEG, SHORT]) {
      const put = connect(s, type, ids[0] ?? "", "leg-right-front");
      expect(put.result.ok).toBe(true);
      expect(legs(put.s).map((l) => typeOf(put.s, l))).toEqual(
        Array(6).fill(type),
      );
      expect(legs(put.s)).toContain("new");
      for (const l of legs(put.s))
        expect(rowOf(put.s, l)).toBe(rowOf(put.s, ids[0] ?? ""));
    }
  });

  it("is refused in a seam that has its legs", () => {
    const { s, ids } = row([CABINET, CABINET]);
    const { result } = connect(s, LEG, ids[1] ?? "", "leg-left-front");
    expect(result.ok ? [] : result.violations.map((v) => v.code)).toEqual([
      "leg-not-needed",
    ]);
  });
});

describe("between the wall and the floor", () => {
  it("stands where it is put lower than 45 cm over the floor, and hangs from there up", () => {
    for (const [y, connector] of [
      [0, "foot-back"],
      [0.44, "foot-back"],
      [0.45, "back"],
      [1.45, "back"],
    ] as const) {
      const { s, id } = put(room(), CABINET, 0, y);
      expect(mates(s, id)).toEqual([connector]);
      expect(at(s, id)[1]).toBe(connector === "back" ? y : 0.15);
      expect(legs(s)).toHaveLength(connector === "back" ? 0 : 4);
    }
  });

  it("hangs once raised to 45 cm, losing its legs, and stands again once lowered", () => {
    const { s, id } = put(room(), CABINET, 0);
    // A little up it stays standing.
    expect(codes(move(s, id, [0, 0.1, 0]))).toEqual(["in-place"]);
    const hung = done(move(s, id, [0, 1.3, 0]));
    expect(at(hung, id)).toEqual([0, 1.45, -1.78]);
    expect(legs(hung)).toEqual([]);
    expect(
      hung.editor.model.entities.get(rowOf(hung, id))?.components.rowType,
    ).toBe("kitchen/wall-row@1");
    const down = done(move(hung, id, [0, -1.3, 0]));
    expect(at(down, id)).toEqual([0, 0.15, -1.78]);
    expect(legs(down)).toHaveLength(4);
    // No row is left behind empty.
    const rows = [...down.editor.model.entities.values()].filter(
      (e) => e.components.rowType !== undefined,
    );
    expect(rows).toHaveLength(1);
  });

  it("takes a unit out of a standing row, which closes up", () => {
    const { s, ids } = row([CABINET, BASE, CABINET]);
    const after = done(move(s, ids[0] ?? "", [0, 1.3, 0]));
    expect(mates(after, ids[0] ?? "")).toEqual(["back"]);
    expect(legs(after)).toHaveLength(4);
    expect(rowOf(after, ids[1] ?? "")).toBe(rowOf(after, ids[2] ?? ""));
  });

  it("moves a whole row up and down", () => {
    const { s, ids } = row([CABINET, DOUBLE, CABINET]);
    const up = done(move(s, rowOf(s, ids[0] ?? ""), [0, 1.3, 0]));
    expect(ids.map((id) => at(up, id))).toEqual([
      [0, 1.45, -1.78],
      [0.86, 1.45, -1.78],
      [1.72, 1.45, -1.78],
    ]);
    expect(legs(up)).toEqual([]);
    const down = done(move(up, rowOf(up, ids[0] ?? ""), [0, -1.3, 0]));
    expect(ids.map((id) => at(down, id)[1])).toEqual([0.15, 0.15, 0.15]);
    expect(legs(down)).toHaveLength(8);
  });

  it("refuses to hang a row with a base section in it", () => {
    const { s, ids } = row([CABINET, BASE]);
    const refused = move(s, rowOf(s, ids[0] ?? ""), [0, 1.3, 0]);
    expect(refused.ok).toBe(false);
  });

  it("undoes in one step", () => {
    const { s, id } = put(room(), CABINET, 0);
    const hung = done(move(s, id, [0, 1.3, 0]));
    const back = undo(hung);
    expect(at(back, id)).toEqual([0, 0.15, -1.78]);
    expect(legs(back).sort()).toEqual(legs(s).sort());
  });
});

describe("click to add", () => {
  it("offers a wall cabinet only places on the wall, also beside base sections", () => {
    const { s } = row([BASE, BASE]);
    const options = addOptions(s, CABINET, { all: true });
    expect(options.length).toBeGreaterThan(0);
    for (const { preview, entity } of options)
      expect(mates(preview, entity)).toContain("back");
  });
});
