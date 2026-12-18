// Selecting a group first, then drilling down (decided with the owner 16 Dec 2026; see
// "Select a group first, then drill down" in the spec). A click on a part selects the
// outermost group it is in; each further click on it goes one level down, to a set
// nested in it, the slot group it is in, and the part itself.

import { holdsMembers } from "@space-model/authoring";
import type { EntityId, Model } from "@space-model/core";
import { isSlotGroup } from "@space-model/core";

/** True if `id` is a level a click may select on the way down to a part in it. */
function isLevel(model: Model, id: EntityId): boolean {
  const c = model.entities.get(id)?.components;
  if (c?.selectsFirst === true) return true;
  if (c?.members === undefined || c.instanceOf !== undefined) return false;
  // A slot group is a level while it holds more than one article.
  return !isSlotGroup(model, id) || c.members.length > 1;
}

/**
 * The levels a click on `entity` goes through, outermost first: the groups it is in, up
 * the parent tree (sets, sets nested in them, slot groups and assemblies), then itself.
 * A group marked `selectsFirst`, such as a room's windows, is the outermost: the climb
 * stops there.
 */
export function selectionPath(model: Model, entity: EntityId): EntityId[] {
  const path = [entity];
  const seen = new Set(path);
  let at = model.entities.get(entity)?.components.parent;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    if (isLevel(model, at)) path.unshift(at);
    if (model.entities.get(at)?.components.selectsFirst === true) break;
    at = model.entities.get(at)?.components.parent;
  }
  return path;
}

/**
 * What a plain click on `clicked` selects while `current` is selected: the next level
 * down if `current` is on the way to it; the same level of its own way when it is in the
 * same outermost group as `current`, below that group (another chair of the same set);
 * else its outermost group. The part itself stays selected when clicked again.
 */
export function clickSelects(
  model: Model,
  current: EntityId | undefined,
  clicked: EntityId,
): EntityId {
  const path = selectionPath(model, clicked);
  const at = current === undefined ? -1 : path.indexOf(current);
  if (at >= 0) return path[Math.min(at + 1, path.length - 1)] as EntityId;
  return sameLevel(model, current, path) ?? (path[0] as EntityId);
}

/**
 * What a Shift- or ⌘-click on `clicked` adds while `current` is selected: what a plain
 * click would select there at the same depth as `current`, or its outermost group with
 * nothing selected or `current` in another group at the top.
 */
export function addSelects(
  model: Model,
  current: EntityId | undefined,
  clicked: EntityId,
): EntityId {
  const path = selectionPath(model, clicked);
  if (current === undefined || !model.entities.has(current))
    return path[0] as EntityId;
  const depth = selectionPath(model, current).length - 1;
  return path[Math.min(depth, path.length - 1)] as EntityId;
}

/** The level above `current` (Esc), or undefined at the top: then Esc lets go. */
export function levelUp(model: Model, current: EntityId): EntityId | undefined {
  const path = selectionPath(model, current);
  return path.length > 1 ? path[path.length - 2] : undefined;
}

/** `path`'s level at the depth of `current`, if both are in the same outermost group. */
function sameLevel(
  model: Model,
  current: EntityId | undefined,
  path: readonly EntityId[],
): EntityId | undefined {
  if (current === undefined || !model.entities.has(current)) return undefined;
  const mine = selectionPath(model, current);
  if (mine.length < 2 || mine[0] !== path[0]) return undefined;
  return path[Math.min(mine.length - 1, path.length - 1)];
}

/**
 * True if Delete is not offered for `selection` here: any of it a group that does not
 * hold its members, such as a dining set (see "A bookcase is deleted whole" in the spec),
 * a choice of this view's.
 */
export function deleteNotOffered(
  model: Model,
  selection: readonly EntityId[],
): boolean {
  return selection.some(
    (id) =>
      model.entities.get(id)?.components.members !== undefined &&
      !holdsMembers(model, id),
  );
}
