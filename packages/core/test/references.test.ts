import { describe, expect, it } from "vitest";
import {
  type Catalog,
  type Command,
  createEditor,
  incomplete,
  modelReferenceOf,
  REFERENCE,
  referenceModule,
  worldTransform,
} from "../src/index.js";

// A post with a socket at its top, and a peg that fits it: what a referenced model's
// group may leave open, mated with a part of the referencing model.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    socket: { matesWith: ["peg"] },
    peg: { matesWith: ["socket"] },
  },
  types: [
    {
      id: "post@1",
      connectors: [
        { name: "top", kind: "socket", frame: { position: [0, 1, 0] } },
      ],
    },
  ],
};

function editor() {
  const e = createEditor({ actor: "test", modules: [referenceModule] });
  const install = e.dispatch({ type: "InstallCatalog", catalog });
  expect(install.ok).toBe(true);
  return e;
}

const reference = (connectors: unknown[]): Command => ({
  type: "CreateEntity",
  id: "kitchen",
  ext: {
    [REFERENCE]: {
      model: "kitchen-1",
      version: 2,
      group: "group",
      connectors,
    } as never,
  },
});

describe("a model reference", () => {
  it("offers the connectors it stores and is placed through them", () => {
    const e = editor();
    const result = e.dispatchAction({
      label: "Place",
      commands: [
        {
          type: "CreateEntity",
          id: "post",
          instanceOf: "post@1",
          transform: { position: [2, 0, 0] },
        },
        reference([
          {
            name: "peg-1.bottom",
            kind: "peg",
            frame: { position: [1, 0, 0], yaw: 0 },
            required: true,
          },
        ]),
        {
          type: "Connect",
          from: { entity: "kitchen", connector: "peg-1.bottom" },
          to: { entity: "post", connector: "top" },
        },
      ],
    });
    expect(result.ok).toBe(true);
    // The peg sits on the post's top, so the reference's origin is 1 m back from it.
    expect(worldTransform(e.model, "kitchen").position).toEqual([1, 1, 0]);
    expect(modelReferenceOf(e.model, "kitchen")?.version).toBe(2);
    expect(incomplete(e.model)).toEqual([]);
  });

  it("shows a required connector left open under Incomplete", () => {
    const e = editor();
    const result = e.dispatch(
      reference([
        {
          name: "a.back",
          kind: "peg",
          frame: { position: [0, 0, 0] },
          required: true,
        },
        { name: "a.side", kind: "peg", frame: { position: [1, 0, 0] } },
      ]),
    );
    expect(result.ok).toBe(true);
    expect(incomplete(e.model)).toEqual([
      { entity: "kitchen", kind: "unconnected", connector: "a.back" },
    ]);
  });

  it("refuses a reference that is not one", () => {
    const e = editor();
    for (const bad of [
      { model: "Kitchen", version: 1, group: "g", connectors: [] },
      { model: "kitchen", version: 0, group: "g", connectors: [] },
      { model: "kitchen", version: 1, group: "g", connectors: [{ name: "a" }] },
    ]) {
      const result = e.dispatch({
        type: "CreateEntity",
        id: "r",
        ext: { [REFERENCE]: bad as never },
      });
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.violations[0]?.code).toBe("invalid-component");
    }
  });
});
