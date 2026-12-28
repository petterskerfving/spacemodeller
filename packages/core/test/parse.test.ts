import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  ParseError,
  parseCatalog,
  parseCommand,
} from "../src/index.js";

const catalog: Catalog = {
  name: "c",
  label: "C",
  connectorKinds: {
    peg: { matesWith: ["hole"] },
    hole: { matesWith: ["peg"], releases: "facing" },
    stud: { matesWith: [], releases: "up" },
  },
  types: [
    {
      id: "plate@1",
      label: "Plate",
      envelope: { size: [1, 2, 3], min: [-0.5, 0, -1.5] },
      behaviours: [{ type: "no-overlap", margin: 0.5 }],
      connectors: [
        {
          name: "hole",
          kind: "hole",
          required: false,
          frame: { position: [0, 0, 0], yaw: 1.5 },
          grid: { pitch: 0.032, columns: 3, rows: 4 },
        },
      ],
    },
    { id: "bare@1" },
    { id: "rug@1", envelope: { size: [2, 0.01, 3] }, flat: true },
  ],
};

const throwsParse = (fn: () => unknown, message: RegExp) => {
  expect(fn).toThrow(ParseError);
  expect(fn).toThrow(message);
};

describe("parseCatalog", () => {
  it("round-trips a catalog through JSON", () => {
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
  });

  it("names the path of what is wrong", () => {
    const bad = (change: (c: Catalog) => void) => {
      const copy = JSON.parse(JSON.stringify(catalog));
      change(copy);
      return () => parseCatalog(copy);
    };
    throwsParse(() => parseCatalog(null), /catalog: expected an object/);
    throwsParse(
      bad(
        (c) =>
          ((
            c.connectorKinds as Record<
              string,
              { matesWith: string[]; releases?: string }
            >
          ).stud = { matesWith: [], releases: "sideways" }),
      ),
      /catalog\.connectorKinds\.stud\.releases: expected "up", "down" or "facing"/,
    );
    throwsParse(
      bad((c) => ((c as unknown as { name: unknown }).name = "")),
      /catalog\.name: expected a non-empty string/,
    );
    throwsParse(
      bad((c) => ((c.types[0] as unknown as { id: string }).id = "plate")),
      /types\[0\]\.id: expected a versioned id/,
    );
    throwsParse(
      bad(
        (c) => ((c.types[0] as unknown as { envelop: unknown }).envelop = {}),
      ),
      /types\[0\]: unknown field envelop/,
    );
    throwsParse(
      bad((c) => {
        const t = c.types[0] as unknown as { envelope: { size: number[] } };
        t.envelope.size = [1, 0, 3];
      }),
      /envelope\.size\[1\]: expected a number above 0/,
    );
    throwsParse(
      bad((c) => {
        const t = c.types[0] as unknown as { envelope: { min: unknown } };
        t.envelope.min = [0, 0];
      }),
      /envelope\.min: expected three numbers/,
    );
    throwsParse(
      bad((c) => {
        const t = c.types[0] as unknown as {
          connectors: [{ grid: { rows: number } }];
        };
        t.connectors[0].grid.rows = 1.5;
      }),
      /grid\.rows: expected an integer/,
    );
    throwsParse(
      bad((c) => {
        const t = c.types[0] as unknown as {
          connectors: [{ frame: { position: number[] } }];
        };
        t.connectors[0].frame.position = [1, 2];
      }),
      /frame\.position: expected three numbers/,
    );
    throwsParse(
      bad((c) => {
        const t = c.types[0] as unknown as { behaviours: unknown[] };
        t.behaviours = [{ margin: 1 }];
      }),
      /behaviours\[0\]\.type/,
    );
    throwsParse(
      bad((c) => ((c.types[2] as unknown as { flat: unknown }).flat = "yes")),
      /types\[2\]\.flat: expected true or false/,
    );
  });
});

describe("parseCommand", () => {
  it("reads every command", () => {
    const commands = [
      { type: "CreateEntity", id: "a" },
      {
        type: "CreateEntity",
        id: "a",
        label: "A",
        instanceOf: "plate@1",
        transform: { position: [0, 1, 2], yaw: 3 },
      },
      { type: "CreateEntity", id: "g", selectsFirst: true },
      { type: "SetSelectsFirst", entity: "g", selectsFirst: true },
      { type: "SetSelectsFirst", entity: "g" },
      { type: "AddToGroup", group: "g", member: "a" },
      { type: "RemoveFromGroup", group: "g", member: "a" },
      {
        type: "Connect",
        from: { entity: "a", connector: "peg" },
        to: { entity: "b", connector: "hole", at: [1, 2] },
      },
      { type: "InstallCatalog", catalog },
      {
        type: "AttachBehaviour",
        entity: "a",
        behaviour: { type: "no-overlap", margin: 1 },
      },
      { type: "DetachBehaviour", entity: "a", behaviour: "no-overlap" },
    ];
    for (const command of commands) {
      expect(parseCommand(JSON.parse(JSON.stringify(command)))).toEqual(
        command,
      );
    }
  });

  it("rejects bad commands, naming the path", () => {
    throwsParse(
      () => parseCommand({ type: "Explode" }),
      /command\.type: expected one of/,
    );
    throwsParse(
      () => parseCommand({ type: "CreateEntity" }),
      /command\.id: expected a non-empty string/,
    );
    throwsParse(
      () => parseCommand({ type: "CreateEntity", id: "a", colour: "red" }),
      /unknown field colour/,
    );
    throwsParse(
      () =>
        parseCommand({ type: "CreateEntity", id: "a", selectsFirst: false }),
      /command\.selectsFirst: expected true/,
    );
    throwsParse(
      () =>
        parseCommand(
          {
            type: "Connect",
            from: { entity: "a", connector: "x" },
            to: { entity: "b", connector: "y", at: [1.5, 0] },
          },
          "commands[3]",
        ),
      /commands\[3\]\.to\.at\[0\]: expected an integer/,
    );
    throwsParse(
      () => parseCommand("CreateEntity"),
      /command: expected an object/,
    );
  });
});

describe("InstallCatalog", () => {
  it("rejects a connector of an unknown kind", () => {
    const editor = createEditor({ actor: "t" });
    const result = editor.install({
      name: "x",
      connectorKinds: {},
      types: [
        {
          id: "x@1",
          connectors: [
            { name: "c", kind: "ghost", frame: { position: [0, 0, 0] } },
          ],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.violations.map((v) => v.code)).toEqual([
        "unknown-connector-kind",
      ]);
  });

  it("accepts a kind defined by an earlier catalog", () => {
    const editor = createEditor({ actor: "t" });
    editor.install({
      name: "base",
      connectorKinds: { k: { matesWith: [] } },
      types: [],
    });
    const result = editor.install({
      name: "more",
      connectorKinds: {},
      types: [
        {
          id: "x@1",
          connectors: [
            { name: "c", kind: "k", frame: { position: [0, 0, 0] } },
          ],
        },
      ],
    });
    expect(result.ok).toBe(true);
  });
});
