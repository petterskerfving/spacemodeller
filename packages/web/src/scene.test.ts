import { createEditor } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { parts } from "./scene.js";

describe("parts", () => {
  it("draws each box from its envelope's min, a corner of the part by default", () => {
    const editor = createEditor({ actor: "test" });
    editor.install({
      name: "test",
      connectorKinds: {},
      types: [
        { id: "crate@1", envelope: { size: [1, 1, 1] } },
        {
          id: "stool@1",
          envelope: { size: [0.4, 0.5, 0.4], min: [-0.2, 0, -0.2] },
        },
      ],
    });
    for (const [id, type] of [
      ["crate", "crate@1"],
      ["stool", "stool@1"],
    ] as const) {
      editor.dispatch({
        type: "CreateEntity",
        id,
        instanceOf: type,
        transform: { position: [0, 0, 0] },
      });
    }
    const byId = new Map(parts(editor.model).map((p) => [p.id, p]));
    expect(byId.get("crate")?.min).toEqual([0, 0, 0]);
    expect(byId.get("stool")?.min).toEqual([-0.2, 0, -0.2]);
  });
});
