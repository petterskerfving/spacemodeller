// How the chairs or benches round a dining table move together (decided with the owner
// 20 Dec 2026, see "Moving a whole slot type" in the spec). A dining template names the
// arrangement `around-anchor` on its chair or bench slot type; this module registers the
// code for that name. The dining domain's only code: the rest of it is data.

import { type ActionResult, act, type Session } from "@space-model/authoring";
import {
  type Behaviour,
  type CatalogTemplate,
  type Command,
  type DomainModule,
  type EntityId,
  type Model,
  moveMembers,
} from "@space-model/core";
import { diningCatalog } from "./catalog.js";

/** The arrangement's name, as a template's `slotTypes` give it. */
export const AROUND_ANCHOR = "around-anchor";

/**
 * Round a table: each article moves forward along its own facing, so forward is in
 * towards the table and back is away from it, and turns where it stands; `by` moves each
 * by the same amount in the world.
 */
export const aroundAnchor: Behaviour<Record<string, never>> = {
  type: AROUND_ANCHOR,
  parse: () => ({ ok: true, params: {} }),
  moved(entity, model, _params, ask) {
    const forward = ask.forward ?? 0;
    const turn = ask.turn ?? 0;
    return moveMembers(model, entity.id, (world) => {
      // Its own facing is its +z, turned by its yaw.
      const sin = Math.sin(world.yaw);
      const cos = Math.cos(world.yaw);
      return {
        position: [
          world.position[0] + ask.by[0] + forward * sin,
          world.position[1] + ask.by[1],
          world.position[2] + ask.by[2] + forward * cos,
        ],
        yaw: world.yaw + turn,
      };
    });
  },
};

/** The dining domain's code, for each editor a client or the server creates. */
export const diningModule: DomainModule = {
  name: "dining",
  components: {},
  behaviours: [aroundAnchor],
};

/** The newest version of each dining template, by name. */
const newest = new Map<string, CatalogTemplate>();
for (const template of diningCatalog.templates ?? []) {
  const name = template.id.split("@")[0] as string;
  const version = (t: CatalogTemplate) => Number(t.id.split("@")[1]);
  const known = newest.get(name);
  if (!known || version(template) > version(known)) newest.set(name, template);
}

/**
 * The arrangement a slot group without one should have: the one the newest version of
 * its set's dining template names for its slot type, if any.
 */
function arrangementFor(model: Model, group: EntityId): string | undefined {
  const c = model.entities.get(group)?.components;
  if (c?.slotType === undefined || c.arrangement !== undefined)
    return undefined;
  const set = c.parent === undefined ? undefined : model.entities.get(c.parent);
  const template = set?.components.template;
  if (template === undefined) return undefined;
  const name = template.split("@")[0] as string;
  return newest.get(name)?.slotTypes?.[c.slotType]?.arrangement;
}

/**
 * The slot groups of dining sets placed from templates published before they named an
 * arrangement, such as the chairs of a `dining-set@6`, that lack one.
 */
export function unarrangedSlotGroups(model: Model): EntityId[] {
  return [...model.entities.keys()].filter(
    (id) => arrangementFor(model, id) !== undefined,
  );
}

/**
 * Gives each slot group `unarrangedSlotGroups` finds the arrangement its template's newest
 * version names, as one step, so their chairs and benches move round their tables as
 * those of sets placed now do. Run once when a model is opened, as marking window groups
 * is (decided with the owner 20 Dec 2026).
 */
export function arrangeSlotGroups(session: Session): ActionResult {
  const model = session.editor.model;
  const groups = unarrangedSlotGroups(model);
  if (groups.length === 0)
    return {
      ok: false,
      violations: [
        {
          code: "nothing-to-arrange",
          message:
            "Every slot group of a dining set already has its arrangement",
        },
      ],
    };
  return act(session, (editor) => {
    const commands: Command[] = groups.map((group) => ({
      type: "SetArrangement",
      group,
      arrangement: arrangementFor(model, group) as string,
    }));
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Arrange the chairs and benches of ${groups.length === 1 ? "a dining set" : `${groups.length} dining sets`} round their tables`,
      entity: groups[0] as EntityId,
    };
  });
}
