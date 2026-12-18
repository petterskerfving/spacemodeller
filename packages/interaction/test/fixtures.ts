// Small models built from core commands: the interaction layer, like `authoring`, never
// imports from a domain package, tests included (CLAUDE.md, rule 2).

import { type Session, startSession } from "@space-model/authoring";
import type { Catalog, Command } from "@space-model/core";

export const catalog: Catalog = {
  name: "test",
  label: "Test things",
  connectorKinds: {},
  types: [
    { id: "box@1", label: "Box", envelope: { size: [1, 1, 1] } },
    {
      id: "chair@1",
      label: "Chair",
      categories: ["chair"],
      envelope: { size: [0.5, 1, 0.5] },
    },
  ],
};

const HERE = { position: [0, 0, 0] as const, yaw: 0 };

/** An entity `id` that moves with `parent`, in its members when `member`. */
function under(id: string, parent: string, member = true): Command[] {
  return [
    { type: "CreateEntity", id, parent, transform: HERE },
    ...(member
      ? [{ type: "AddToGroup", group: parent, member: id } as Command]
      : []),
  ];
}

/**
 * A room with two windows in its window group (marked to be selected first), and a set
 * holding a nested set with two parts, and a loose part.
 */
export const seed: readonly Command[] = [
  { type: "CreateEntity", id: "room" },
  {
    type: "CreateEntity",
    id: "windows",
    parent: "room",
    transform: HERE,
    selectsFirst: true,
  },
  ...under("win1", "windows", false),
  ...under("win2", "windows", false),
  { type: "CreateEntity", id: "set" },
  ...under("inner", "set"),
  ...under("a", "inner"),
  ...under("b", "inner"),
  { type: "CreateEntity", id: "loose" },
];

/** A session over `commands`, by default `seed`. */
export function session(commands: readonly Command[] = seed): Session {
  return startSession(catalog, commands, { actor: "test" });
}
