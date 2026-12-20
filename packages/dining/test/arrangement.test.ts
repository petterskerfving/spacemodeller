// The chairs and benches round a dining table move together by the arrangement
// `around-anchor` (decided with the owner 20 Dec 2026, see "Moving a whole slot type" in
// the spec).

import { readFileSync } from "node:fs";
import {
  pushSlotType,
  type Session,
  startSession,
  turnSlotType,
} from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import {
  type Catalog,
  type EntityId,
  parseCatalog,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  AROUND_ANCHOR,
  arrangeSlotGroups,
  diningCatalog,
  diningModule,
  unarrangedSlotGroups,
} from "../src/index.js";

// As in the catalog's tests: the sets' centrepiece comes from the accessories catalog.
const accessories = parseCatalog(
  JSON.parse(
    readFileSync(
      new URL("../../accessories/catalogs/accessories.json", import.meta.url),
      "utf8",
    ),
  ),
  "accessories",
);
const withPlants: Catalog = {
  ...diningCatalog,
  connectorKinds: {
    ...accessories.connectorKinds,
    ...diningCatalog.connectorKinds,
  },
  types: [...diningCatalog.types, ...accessories.types],
};

function ok(result: ReturnType<typeof pushSlotType>): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A set of `template` placed at the origin, with the dining module. */
function placed(template: string) {
  const session = startSession(withPlants, [], {
    actor: "test",
    modules: [diningModule],
  });
  const result = placeAt(session, template, { position: [0, 0, 0] });
  if (!result.ok) throw new Error(result.violations[0]?.message);
  const set = result.step.entity;
  const slots = result.session.editor.model.entities.get(set)?.components.slots;
  return { session: result.session, set, slots: slots ?? {} };
}

describe("the newest dining sets", () => {
  it("are the versions before them, naming around-anchor on their chairs or benches", () => {
    const templates = diningCatalog.templates ?? [];
    for (const [name, version, slotType] of [
      ["dining-set", 7, "chair"],
      ["dining-set-round", 6, "chair"],
      ["dining-set-glass", 6, "chair"],
      ["dining-set-benches", 6, "bench"],
    ] as const) {
      const before = templates.find((t) => t.id === `${name}@${version - 1}`);
      const now = templates.find((t) => t.id === `${name}@${version}`);
      expect({ ...now, id: before?.id }).toEqual({
        ...before,
        slotTypes: { [slotType]: { arrangement: AROUND_ANCHOR } },
      });
    }
  });

  it("give their chairs the arrangement when placed", () => {
    const { session, set } = placed("dining-set@7");
    expect(
      session.editor.model.entities.get(`${set}.chair`)?.components.arrangement,
    ).toBe(AROUND_ANCHOR);
    expect(unarrangedSlotGroups(session.editor.model)).toEqual([]);
  });
});

describe("around-anchor", () => {
  it("moves each chair forward along its own facing, and turns each where it stands", () => {
    const { session, set, slots } = placed("dining-set@7");
    const chair = slots["chair-1"] as EntityId;
    const side = slots["chair-5"] as EntityId;
    const was = (s: Session, id: EntityId) =>
      worldTransform(s.editor.model, id);
    // Chair 1 faces -z and chair 5 +x: pulled back 0.2 m, each goes away from the table.
    const back = ok(pushSlotType(session, set, "chair", -0.2));
    expect(was(back, chair).position[2]).toBeCloseTo(
      was(session, chair).position[2] + 0.2,
      9,
    );
    expect(was(back, side).position[0]).toBeCloseTo(
      was(session, side).position[0] - 0.2,
      9,
    );
    const turned = ok(turnSlotType(back, set, "chair", Math.PI / 12));
    expect(was(turned, chair).position).toEqual(
      was(back, chair).position.map((v) => expect.closeTo(v, 9)),
    );
    expect(was(turned, chair).yaw).toBeCloseTo(
      was(back, chair).yaw + Math.PI / 12 - 2 * Math.PI,
      9,
    );
  });

  it("moves the benches of the benches set the same way", () => {
    const { session, set } = placed("dining-set-benches@6");
    expect(pushSlotType(session, set, "bench", -0.1).ok).toBe(true);
  });
});

describe("a set placed before its template named the arrangement", () => {
  it("is refused forward, until opening the model arranges it, once", () => {
    const { session, set } = placed("dining-set@6");
    const refused = pushSlotType(session, set, "chair", -0.1);
    expect(refused.ok || refused.violations.map((v) => v.code)).toEqual([
      "no-forward",
    ]);
    expect(unarrangedSlotGroups(session.editor.model)).toEqual([
      `${set}.chair`,
    ]);
    const arranged = ok(arrangeSlotGroups(session));
    expect(arranged.editor.history.undo).toBe(
      "Arrange the chairs and benches of a dining set round their tables",
    );
    expect(
      arranged.editor.model.entities.get(`${set}.chair`)?.components
        .arrangement,
    ).toBe(AROUND_ANCHOR);
    expect(pushSlotType(arranged, set, "chair", -0.1).ok).toBe(true);
    const again = arrangeSlotGroups(arranged);
    expect(again.ok || again.violations[0]?.code).toBe("nothing-to-arrange");
  });

  it("arranges every earlier version, and no slot group its template does not name", () => {
    for (const template of [
      "dining-set@1",
      "dining-set-round@1",
      "dining-set-glass@5",
      "dining-set-benches@5",
    ]) {
      const { session } = placed(template);
      expect(unarrangedSlotGroups(session.editor.model), template).toHaveLength(
        1,
      );
    }
  });
});
