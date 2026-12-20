// A set: a group placed from a template (decided with the owner 20 Dec 2026, see "Ninth
// slice, the one registry" under "Rows are entities" in the spec). Every such group
// carries it, given by its `template` component as a slot group is given its
// arrangement. It has no core hooks: the authoring layer adds the places a set offers
// what is moved (its slots) as its intent hooks.

import type { Behaviour } from "../api.js";

export const set: Behaviour<Record<string, never>> = {
  type: "set",
  parse: () => ({ ok: true, params: {} }),
};
