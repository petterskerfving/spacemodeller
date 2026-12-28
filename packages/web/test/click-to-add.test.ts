import {
  type ActionResult,
  addOptions,
  place,
  type RemoveResult,
  remove,
  type Session,
  startSession,
} from "@space-model/authoring";
import { worldTransform } from "@space-model/core";
import { initialState, reduce } from "@space-model/interaction";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { placeOnFloorAt, startDemoSession } from "../src/session.js";

// Click to add with the real domains (see "Click to add" in the spec): the places come
// from connectors, what others offer and the behaviours an item carries, never from
// what it is.

function done(result: ActionResult | RemoveResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

const x = (s: Session, id: string) =>
  +worldTransform(s.editor.model, id).position[0].toFixed(3) + 0;

/** Three sections in a row along wall w1 (z = -2), from x = 0.7. */
function row(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  s = done(addSpace(s, { id: "room" }));
  s = done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
  for (const at of [1, 1.6, 2.2])
    s = done(placeOnFloorAt(s, "stove@1", [at, 0, -1]));
  return s;
}

describe("click to add with the domains", () => {
  it("offers a section each seam and end of a row, before standing alone", () => {
    const s = row();
    expect(["k1", "k2", "k3"].map((id) => x(s, id))).toEqual([1, 1.86, 2.72]);
    const options = addOptions(s, "base-cabinet@1");
    // Two seams (the parts after it yielding), the row's two ends, then alone.
    expect(options.map((o) => x(o.preview, o.entity))).toEqual([
      1.86, 2.72, 0.14, 3.58, 4.08,
    ]);
    expect(options.map((o) => o.offered)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    // At the first seam the row opens: the second and third parts move along.
    const seam = options[0]?.preview as Session;
    expect(["k1", "k2", "k3"].map((id) => x(seam, id))).toEqual([
      1, 2.72, 3.58,
    ]);
    // Picked, the place intent asked as the option says puts it in the seam too.
    const picked = done(place(s, "base-cabinet@1", options[0]?.ask ?? {}));
    expect(["k1", "k2", "k3"].map((id) => x(picked, id))).toEqual([
      1, 2.72, 3.58,
    ]);
  });

  it("puts the seams beside a selected section first", () => {
    const options = addOptions(row(), "base-cabinet@1", { selection: ["k3"] });
    expect(options.map((o) => [x(o.preview, o.entity), o.bySelection])).toEqual(
      [
        [2.72, true],
        [3.58, true],
        [1.86, false],
        [0.14, false],
        [4.08, false],
      ],
    );
  });

  it("offers a chair the free slot of a set, and the set's slot first when it is selected", () => {
    let s = startDemoSession({ actor: "t" });
    s = done(place(s, "dining-set@6", { at: [0, 0, 0] }));
    const model = s.editor.model;
    const chair = [...model.entities.values()].find((e) =>
      e.components.instanceOf?.startsWith("chair@"),
    );
    const set = chair?.components.parent as string;
    s = done(remove(s, [chair?.id as string]));
    const type = chair?.components.instanceOf as string;
    const state = reduce(
      reduce(initialState(s), { type: "choose", entity: set }),
      { type: "offer", item: type },
    );
    const options = state.adding?.options ?? [];
    expect(options.length).toBe(2);
    expect(options[0]?.label).toMatch(/ to Dining set 1$/);
    expect(options[0]?.bySelection).toBe(true);
    expect(options[1]?.offered).toBe(false);
  });

  it("does not try a set on worktops for the plant that stands on its own table", () => {
    // Counted by the ids handed out, one for each entity every try makes.
    const tried = (s: Session) => {
      let ids = 0;
      const fresh = s.newId;
      const options = addOptions(
        {
          ...s,
          newId: (type) => {
            ids++;
            return fresh ? fresh(type) : `t${ids}`;
          },
        },
        "dining-set@7",
      );
      return { ids, options };
    };
    let s = startDemoSession({ seed: [] });
    const plant = s.editor.model.templates
      .get("dining-set@7")
      ?.slots.find((slot) => slot.on !== undefined);
    expect(plant?.fill).toBeDefined();
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    for (const at of [0, 0.86])
      s = done(placeOnFloorAt(s, "base-cabinet@5", [at, 0, -1]));
    const two = tried(s);
    for (const at of [1.72, 2.58, 3.44, 4.3])
      s = done(placeOnFloorAt(s, "base-cabinet@5", [at, 0, -1]));
    const six = tried(s);
    // On the floor, and no more tries for a longer worktop.
    expect(
      six.options.map(
        (o) => worldTransform(o.preview.editor.model, o.entity).position[1],
      ),
    ).toEqual([0]);
    expect(six.ids).toBe(two.ids);
  });
});
