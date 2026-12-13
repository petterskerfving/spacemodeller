import type { Catalog, Command } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { act, startSession, undo } from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [{ id: "stool@1", label: "Stool", envelope: { size: [1, 1, 1] } }],
};

/** Adds a group with two stools in it, as a domain's own action would. */
function addPair(session: ReturnType<typeof startSession>) {
  return act(session, (editor, make) => {
    const group = make.group("pair", "Pair", {
      transform: { position: [0, 0, 0] },
    });
    const a = make.part("stool@1", {
      parent: group.id,
      transform: { position: [0, 0, 0] },
    });
    const b = make.part("stool@1", {
      parent: group.id,
      transform: { position: [2, 0, 0] },
    });
    const commands: Command[] = [
      group,
      a,
      b,
      { type: "AddToGroup", group: group.id, member: a.id },
      { type: "AddToGroup", group: group.id, member: b.id },
    ];
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Add ${group.label}`,
      entity: group.id,
      created: [group.id, a.id, b.id],
    };
  });
}

describe("act", () => {
  it("records a domain's commands as one step that undo takes back whole", () => {
    const s = startSession(catalog, [], { actor: "test" });
    const result = addPair(s);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step).toMatchObject({
      seq: 1,
      label: "Add Pair 1",
      entity: "pair-1",
      created: ["pair-1", "stool-1", "stool-2"],
    });
    expect(
      result.session.editor.model.entities.get("pair-1")?.components.members,
    ).toEqual(["stool-1", "stool-2"]);
    expect(s.editor.model.entities.has("pair-1")).toBe(false); // unchanged
    expect(undo(result.session).editor.model).toEqual(s.editor.model);
  });

  it("labels parts and groups for people when ids come from the client", () => {
    let n = 0;
    const s = startSession(catalog, [], {
      actor: "test",
      newId: () => `id-${++n}`,
    });
    const once = addPair(s);
    if (!once.ok) throw new Error("rejected");
    const twice = addPair(once.session);
    if (!twice.ok) throw new Error("rejected");
    const labels = [...twice.session.editor.model.entities.values()].map(
      (e) => e.components.label,
    );
    expect(labels).toEqual([
      "Pair 1",
      "Stool 1",
      "Stool 2",
      "Pair 2",
      "Stool 3",
      "Stool 4",
    ]);
  });

  it("leaves the session as it was when the core rejects a command", () => {
    const s = startSession(catalog, [], { actor: "test" });
    const once = addPair(s);
    if (!once.ok) throw new Error("rejected");
    // A second pair at the same place overlaps nothing (no behaviours), so make it fail
    // another way: a stool parented to a group that does not exist.
    const result = act(once.session, (editor, make) => {
      const command = make.part("stool@1", {
        parent: "nowhere",
        transform: { position: [0, 0, 0] },
      });
      const sent = editor.dispatch(command);
      return sent.ok
        ? { ok: true, commands: [command], label: "Add", entity: command.id }
        : sent;
    });
    expect(result.ok).toBe(false);
    expect(once.session.steps).toHaveLength(1);
  });
});
