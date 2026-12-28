import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { worldTransform } from "@space-model/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeCommand } from "../src/describe.js";
import { run } from "../src/index.js";
import { parseModelFile, replay } from "../src/model-file.js";

const example = fileURLToPath(
  new URL("../examples/shelving-unit.commands.json", import.meta.url),
);
const mainTs = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "space-model-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(
    args,
    { out: (t) => out.push(t), err: (t) => err.push(t) },
    {},
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function write(name: string, content: unknown): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return path;
}

/** The model in a file, as the CLI loads it. */
function loadModel(path: string) {
  return replay(parseModelFile(readFileSync(path, "utf8"), path), path);
}

async function newUnit(): Promise<string> {
  const model = join(dir, "unit.json");
  expect((await cli("new", model, "--catalog", "demo-shelf")).code).toBe(0);
  const applied = await cli("apply", model, example);
  expect(applied.err).toBe("");
  expect(applied.code).toBe(0);
  return model;
}

describe("the shelving unit from the CLI", () => {
  it("assembles, validates and describes the unit", async () => {
    const model = await newUnit();

    const text = await cli("get", model);
    expect(text.code).toBe(0);
    expect(text.out).toContain("Bookcase (unit)");
    expect(text.out).toContain(
      "Contains: 12 × shelf-pin@1, 3 × shelf@1, 2 × side-panel@1",
    );
    expect(text.out).toContain("shelf-1: 0.194 m above the floor (shelf@1)");
    expect(text.out).toContain("shelf-2: 0.386 m above the floor (shelf@1)");
    expect(text.out).toContain("shelf-3: 0.578 m above the floor (shelf@1)");
    expect(text.out.endsWith("Incomplete: nothing")).toBe(true);

    expect((await cli("get", model, "-o", "bom")).out).toBe(
      "12 × shelf-pin@1\n3 × shelf@1\n2 × side-panel@1",
    );
  });

  it("describes one entity and what is in it", async () => {
    const model = await newUnit();
    expect((await cli("get", model, "shelf-2")).out).toBe(
      "shelf-2: 0.386 m above the floor (shelf@1)\nIncomplete: nothing",
    );
    expect((await cli("get", model, "shelf-2", "-o", "bom")).out).toBe(
      "1 × shelf@1",
    );
    const missing = await cli("get", model, "ghost");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no entity ghost/);
  });

  it("lists the history in order", async () => {
    const model = await newUnit();
    const lines = (await cli("history", model)).out.split("\n");
    expect(lines).toHaveLength(75);
    expect(lines[0]).toBe(" 1  InstallCatalog demo-shelf");
    expect(lines[1]).toBe(" 2  CreateEntity unit");
    expect(lines.at(-1)).toBe(
      "75  SetParent shelf-3-pin-right-back -> shelf-3",
    );
  });

  it("stores the model as commands, one per line, and adds to it", async () => {
    const model = await newUnit();
    const lines = readFileSync(model, "utf8").split("\n");
    expect(lines[0]).toBe("{");
    expect(lines).toContain('  "catalogs": ["demo-shelf"],');
    expect(lines).toContain(
      '    {"type":"CreateEntity","id":"unit","label":"Bookcase","transform":{"position":[0,0,0]}},',
    );

    const more = write("more.json", {
      commands: [{ type: "CreateEntity", id: "note", label: "Note" }],
    });
    const applied = await cli("apply", model, more);
    expect(applied.out).toMatch(
      /Applied 1 commands .* \(76 entries in its log\)/,
    );
    expect((await cli("get", model)).out).toContain("Note");
  });
});

describe("new", () => {
  it("creates an empty model and refuses to overwrite one", async () => {
    const model = join(dir, "m.json");
    expect((await cli("new", model)).code).toBe(0);
    expect((await cli("get", model)).out).toBe("(empty model)");
    expect((await cli("get", model, "-o", "bom")).out).toBe("(no parts)");
    expect((await cli("history", model)).out).toBe("");

    const again = await cli("new", model);
    expect(again.code).toBe(1);
    expect(again.err).toMatch(/already exists/);
  });

  it("rejects an unknown catalog without writing", async () => {
    const model = join(dir, "m.json");
    const result = await cli("new", model, "--catalog", "ikea");
    expect(result.code).toBe(1);
    expect(result.err).toMatch(
      /unknown catalog ikea \(known: demo-shelf, dining, living, kitchen, legs, accessories, architecture\)/,
    );
    expect((await cli("get", model)).code).toBe(1); // no file
  });
});

describe("apply", () => {
  it("writes nothing if any command is rejected", async () => {
    const model = join(dir, "m.json");
    await cli("new", model, "--catalog", "demo-shelf");
    const before = readFileSync(model, "utf8");
    const commands = write("bad.json", [
      { type: "CreateEntity", id: "a" },
      { type: "CreateEntity", id: "a" },
      { type: "CreateEntity", id: "b", instanceOf: "nothing@1" },
    ]);

    const result = await cli("apply", model, commands);

    expect(result.code).toBe(1);
    expect(result.err).toContain("command #2 (CreateEntity a): entity-exists");
    expect(result.err).toContain(
      "command #3 (CreateEntity b (nothing@1)): unknown-type",
    );
    expect(result.err).toContain("The commands were not written");
    expect(readFileSync(model, "utf8")).toBe(before);
  });

  it("explains a rejected placement", async () => {
    const model = join(dir, "m.json");
    await cli("new", model, "--catalog", "demo-shelf");
    const commands = write("c.json", [
      {
        type: "CreateEntity",
        id: "p",
        instanceOf: "side-panel@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "pin1", instanceOf: "shelf-pin@1" },
      { type: "CreateEntity", id: "pin2", instanceOf: "shelf-pin@1" },
      {
        type: "Connect",
        from: { entity: "pin1", connector: "peg" },
        to: { entity: "p", connector: "hole", at: [2, 6] },
      },
      {
        type: "Connect",
        from: { entity: "pin2", connector: "peg" },
        to: { entity: "p", connector: "hole", at: [2, 6] },
      },
    ]);
    const result = await cli("apply", model, commands);
    expect(result.code).toBe(1);
    expect(result.err).toContain(
      "command #5 (Connect pin2/peg -> p/hole [2, 6]): parts-overlap: pin2 overlaps pin1",
    );
  });

  it("rejects malformed command files, naming where", async () => {
    const model = join(dir, "m.json");
    await cli("new", model);
    const notJson = await cli("apply", model, write("a.json", "{nope"));
    expect(notJson.err).toMatch(/a\.json: not valid JSON/);
    const notList = await cli("apply", model, write("b.json", { things: [] }));
    expect(notList.err).toMatch(/expected a list of commands/);
    const badCommand = await cli(
      "apply",
      model,
      write("c.json", [{ type: "CreateEntity" }]),
    );
    expect(badCommand.code).toBe(1);
    expect(badCommand.err).toMatch(
      /c\.json: commands\[0\]\.id: expected a non-empty string/,
    );
    expect((await cli("apply", model, join(dir, "missing.json"))).err).toMatch(
      /cannot read/,
    );
  });
});

describe("model files", () => {
  it("reports a model file that is invalid or no longer replays", async () => {
    expect((await cli("get", write("a.json", "nope"))).err).toMatch(
      /a\.json: not valid JSON/,
    );
    expect(
      (
        await cli(
          "get",
          write("b.json", { version: 2, catalogs: [], commands: [] }),
        )
      ).err,
    ).toMatch(/version: expected 1/);
    expect(
      (
        await cli(
          "get",
          write("c.json", { version: 1, catalogs: [], commands: [], extra: 1 }),
        )
      ).err,
    ).toMatch(/unknown field extra/);
    const broken = write("d.json", {
      version: 1,
      catalogs: [],
      commands: [{ type: "CreateEntity", id: "a", instanceOf: "ghost@1" }],
    });
    const result = await cli("get", broken);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(
      /command #1 \(CreateEntity a \(ghost@1\)\) is rejected: unknown-type/,
    );
  });
});

describe("usage", () => {
  it("shows help, and exits with 2 for misuse", async () => {
    expect((await cli("--help")).out).toMatch(/^Usage: space-model/);
    expect((await cli("-h")).code).toBe(0);
    expect((await cli()).code).toBe(2);
    expect((await cli("frobnicate")).code).toBe(2);
    expect((await cli("get")).code).toBe(2);
    expect((await cli("get", "x", "-o", "pdf")).code).toBe(2);
    expect((await cli("get", "x", "--nope")).code).toBe(2);
    expect((await cli("get", "x", "-o")).code).toBe(2);
    expect((await cli("apply", "only-one")).code).toBe(2);
  });
});

describe("as a program", () => {
  it("runs from the command line", async () => {
    const model = join(dir, "m.json");
    const sm = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", mainTs, ...args], {
        cwd: repoRoot,
        encoding: "utf8",
        // Local files, whatever server the shell names.
        env: { ...process.env, SM_SERVER: "" },
      });

    expect(sm("new", model, "--catalog", "demo-shelf").status).toBe(0);
    expect(sm("apply", model, example).status).toBe(0);
    const text = sm("get", model);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain("shelf-3: 0.578 m above the floor (shelf@1)");
    const bad = sm("get", join(dir, "missing.json"));
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/^error: cannot read/);
  });
});

describe("history lines", () => {
  it("tells a SetParent move from leaving a parent", async () => {
    expect(describeCommand({ type: "SetParent", entity: "set" })).toBe(
      "SetParent set -> (none)",
    );
    expect(
      describeCommand({
        type: "SetSelectsFirst",
        entity: "living-windows",
        selectsFirst: true,
      }),
    ).toBe("SetSelectsFirst living-windows on");
    expect(
      describeCommand({
        type: "SetParent",
        entity: "set",
        transform: { position: [5, 0, 0], yaw: 0.5 },
      }),
    ).toBe("SetParent set -> (none) at [5, 0, 0] yaw 0.5");
    expect(
      describeCommand({
        type: "SetContainer",
        entity: "chair",
        container: "kitchen",
      }),
    ).toBe("SetContainer chair -> kitchen");
  });

  it("describes a slide of several mates in one command", () => {
    const line = { entity: "w1", connector: "junction" };
    expect(
      describeCommand({
        type: "Slide",
        from: { entity: "k1", connector: "back" },
        to: line,
        along: 1,
        with: [
          { from: { entity: "k3", connector: "back" }, to: line, along: 2 },
        ],
      }),
    ).toBe(
      "Slide k1/back along w1/junction to 1 m and k3/back along w1/junction to 2 m",
    );
  });

  it("describes taking away an entity's own transform", () => {
    expect(describeCommand({ type: "ClearTransform", entity: "k2" })).toBe(
      "ClearTransform k2",
    );
  });

  it("describes setting and removing a domain component", () => {
    expect(
      describeCommand({
        type: "SetDomainComponent",
        entity: "w",
        component: "test/note",
        value: { u: 1 },
      }),
    ).toBe('SetDomainComponent w test/note = {"u":1}');
    expect(
      describeCommand({
        type: "SetDomainComponent",
        entity: "w",
        component: "test/note",
      }),
    ).toBe("SetDomainComponent w test/note removed");
  });

  it("describes a slot type's article and a slot's follows flag", () => {
    expect(
      describeCommand({
        type: "SetSlotTypeArticle",
        group: "set",
        slotType: "chair",
        article: "chair-modern@1",
      }),
    ).toBe("SetSlotTypeArticle set chair = chair-modern@1");
    expect(
      describeCommand({
        type: "SetSlotFollows",
        group: "set",
        slot: "chair-2",
        follows: false,
      }),
    ).toBe("SetSlotFollows set chair-2 off");
  });

  it("tells taking a member out of a group from adding it", () => {
    expect(
      describeCommand({ type: "AddToGroup", group: "set", member: "chair" }),
    ).toBe("AddToGroup chair -> set");
    expect(
      describeCommand({
        type: "RemoveFromGroup",
        group: "set",
        member: "chair",
      }),
    ).toBe("RemoveFromGroup chair <- set");
  });
});

describe("edit actions", () => {
  it("deletes a shelf with its pins", async () => {
    const model = await newUnit();
    const result = await cli("delete", model, "shelf-1");
    expect(result.err).toBe("");
    expect(result.out).toContain("Deleted shelf-1 and shelf-1-pin-");
    expect((await cli("get", model)).out).toContain(
      "Contains: 8 × shelf-pin@1, 2 × shelf@1, 2 × side-panel@1",
    );
    expect((await cli("history", model)).out).toContain(
      "DeleteEntity shelf-1-pin-",
    );
  });

  it("disconnects connectors, lattice positions included", async () => {
    const model = await newUnit();
    expect(
      (
        await cli(
          "disconnect",
          model,
          "shelf-1/seat-left-front",
          "shelf-1-pin-left-front/ledge",
        )
      ).code,
    ).toBe(0);
    const peg = await cli(
      "disconnect",
      model,
      "panel-left/hole@2,6",
      "shelf-1-pin-left-front/peg",
    );
    expect(peg.err).toBe("");
    // The pin still moves with its shelf, so it stays placed, with its peg open.
    expect((await cli("get", model)).out).toContain(
      "shelf-1-pin-left-front: connector peg is not connected",
    );
    expect((await cli("history", model)).out).toContain(
      "Disconnect panel-left/hole [2, 6] -> shelf-1-pin-left-front/peg",
    );

    const again = await cli(
      "disconnect",
      model,
      "panel-left/hole@2,6",
      "shelf-1-pin-left-front/peg",
    );
    expect(again.code).toBe(1);
    expect(again.err).toContain("not-connected");
  });

  it("moves a part, keeping the way it faces unless told", async () => {
    const model = join(dir, "m.json");
    await cli("new", model, "--catalog", "demo-shelf");
    await cli(
      "apply",
      model,
      write("c.json", [
        {
          type: "CreateEntity",
          id: "p",
          instanceOf: "side-panel@1",
          transform: { position: [0, 0, 0], yaw: 1 },
        },
      ]),
    );
    expect((await cli("move", model, "p", "--to", "1,0,2")).code).toBe(0);
    expect((await cli("history", model)).out).toContain(
      "MoveEntity p to [1, 0, 2] yaw 1",
    );
    expect(
      (await cli("move", model, "p", "--to", "1,0,2", "--yaw", "0")).code,
    ).toBe(0);
    expect((await cli("history", model)).out.trim().split("\n").at(-1)).toMatch(
      /MoveEntity p to \[1, 0, 2\]$/,
    );
  });

  it("moves by the landing: by a distance, turned as it goes, and says where it went", async () => {
    const model = join(dir, "p.json");
    await cli("new", model, "--catalog", "demo-shelf");
    await cli(
      "apply",
      model,
      write("c.json", [
        {
          type: "CreateEntity",
          id: "p",
          instanceOf: "side-panel@1",
          transform: { position: [1, 0, 2], yaw: 1 },
        },
      ]),
    );
    const moved = await cli(
      "move",
      model,
      "p",
      "--by",
      "0.5,0,0",
      "--yaw",
      "0",
    );
    expect(moved.err).toBe("");
    expect(moved.out).toContain("Moved p to [1.5, 0, 2]");
    const t = worldTransform(loadModel(model).model, "p");
    expect(t.position[0]).toBeCloseTo(1.5, 9);
    expect(t.yaw ?? 0).toBeCloseTo(0, 9);
    // With something else to move with it that no landing moves as one, it is refused.
    await cli(
      "apply",
      model,
      write("q.json", [
        {
          type: "CreateEntity",
          id: "q",
          instanceOf: "side-panel@1",
          transform: { position: [3, 0, 2], yaw: 0 },
        },
      ]),
    );
    const together = await cli(
      "move",
      model,
      "p",
      "--by",
      "1,0,0",
      "--with",
      "q",
    );
    expect(together.code).toBe(1);
    expect(together.err).toContain("apart-from-selection");
  });

  it("places a type or a template at a point, landing as a moved one would", async () => {
    // The place intent (see "The place intent" in the spec): made at the point, it lands
    // at the nearest place where what it needs mates, so a section asked for 3 m out
    // into the room stands with its back to the wall, and says where it went.
    const model = join(dir, "placed.json");
    await cli("new", model, "--catalog", "kitchen");
    await cli("space", model, "room");
    await cli(
      "wall",
      model,
      "room",
      "w1",
      "--through",
      "0,-2",
      "--facing",
      "0,1",
    );
    const placed = await cli(
      "place",
      model,
      "base-cabinet@1",
      "--at",
      "1,0,3",
      "--yaw",
      "0.5",
    );
    expect(placed.err).toBe("");
    expect(placed.out).toMatch(/^Add base-cabinet-1 at 1,0,-1\.55 in /);
    const m = loadModel(model).model;
    const [id] = [...m.entities.values()]
      .filter((e) => e.components.instanceOf === "base-cabinet@1")
      .map((e) => e.id);
    // Its back on the wall sets its facing, whatever --yaw asked.
    expect(worldTransform(m, id as string).yaw ?? 0).toBeCloseTo(0, 9);
    // A template places its whole set; something unknown, or no --at, is refused.
    const set = join(dir, "set.json");
    await cli("new", set, "--catalog", "dining");
    const dining = await cli("place", set, "dining-set@1", "--at", "0,0,0");
    expect(dining.err).toBe("");
    expect(dining.out).toMatch(/^Add Dining set 1 /);
    expect((await cli("place", set, "sofa", "--at", "0,0,0")).err).toContain(
      "no type or template sofa",
    );
    expect((await cli("place", set, "dining-set@1")).code).toBe(2);
    expect((await cli("space", set, "room", "--yaw", "0")).code).toBe(0);
    expect(
      (await cli("move", set, "room", "--by", "0,0,0", "--at", "1,0,0")).err,
    ).toContain("--at is an option of place and space only");
  });

  it("lists the places an item could be added, and picks one by its number", async () => {
    // Click to add (see "Click to add" in the spec): `sm add` numbers the places, best
    // first; `sm pick` adds it at one, worked out again, refused with --seen where the
    // model changed so that the option is no longer the same place.
    const model = join(dir, "add.json");
    await cli("new", model, "--catalog", "kitchen");
    await cli("space", model, "room");
    await cli(
      "wall",
      model,
      "room",
      "w1",
      "--through",
      "0,-2",
      "--facing",
      "0,1",
    );
    await cli("place", model, "base-cabinet@1", "--at", "1,0,-1");
    await cli("place", model, "base-cabinet@1", "--at", "1.6,0,-1");
    const listed = await cli("add", model, "base-cabinet@1");
    expect(listed.err).toBe("");
    const lines = listed.out.split("\n");
    const version = /\(version (\d+)\)/.exec(lines[0] ?? "")?.[1];
    expect(version).toBeDefined();
    // The seam between the two, and each end of the row, before standing alone.
    expect(lines.filter((l) => /^ +\d+\. Add /.test(l)).length).toBe(4);
    expect(lines[1]).toMatch(
      /^ {2}1\. Add base-cabinet-3, at [\d.,-]+ facing 0°$/,
    );
    expect(lines.at(-1)).toBe(
      `Pick one: sm pick ${model} base-cabinet@1 <n> --seen ${version}`,
    );
    const first = /at ([\d.,-]+) facing/.exec(lines[1] ?? "")?.[1];
    const picked = await cli(
      "pick",
      model,
      "base-cabinet@1",
      "1",
      "--seen",
      version as string,
    );
    expect(picked.err).toBe("");
    expect(picked.out).toBe(`Add base-cabinet-3 at ${first} in ${model}.`);
    // The model has changed: option 1 of the old list is a different place now.
    const stale = await cli(
      "pick",
      model,
      "base-cabinet@1",
      "1",
      "--seen",
      version as string,
    );
    expect(stale.code).toBe(1);
    expect(stale.err).toContain("options-changed");
    expect((await cli("pick", model, "base-cabinet@1", "9")).err).toContain(
      "no-such-option",
    );
    expect(
      (await cli("add", model, "base-cabinet@1", "--seen", "1")).err,
    ).toContain("--seen is an option of pick only");
  });

  it("puts a kitchen section first in a corner, and lists every legal place with --all", async () => {
    // See "A domain chooses the first place" under "Click to add" in the spec: the same
    // first place as the web view, and the full list on asking.
    const model = join(dir, "corner.json");
    for (const args of [
      ["new", model, "--catalog", "kitchen"],
      ["space", model, "room"],
      ["wall", model, "room", "w1", "--through", "0,-2", "--facing", "0,1"],
      [
        "wall",
        model,
        "room",
        "w2",
        "--through",
        "3,0",
        "--facing",
        "-1,0",
        "--meets",
        "w1",
      ],
      [
        "wall",
        model,
        "room",
        "w3",
        "--through",
        "0,2",
        "--facing",
        "0,-1",
        "--meets",
        "w2",
      ],
      [
        "wall",
        model,
        "room",
        "w4",
        "--through",
        "-3,0",
        "--facing",
        "1,0",
        "--meets",
        "w3",
      ],
      ["join", model, "w4", "w1"],
    ]) {
      const result = await cli(...args);
      expect(result.err).toBe("");
    }
    const short = (await cli("add", model, "base-cabinet@6")).out.split("\n");
    const options = (lines: string[]) =>
      lines.filter((l) => /^ +\d+\. Add /.test(l));
    // The corner first, then the middle of each wall, as before.
    expect(options(short)).toHaveLength(5);
    expect(short[1]).toMatch(/^ {2}1\. Add .*, at 2\.55,0,-1\.57 facing -90°$/);
    const all = (await cli("add", model, "base-cabinet@6", "--all")).out.split(
      "\n",
    );
    expect(all[0]).toMatch(/^Every legal place for base-cabinet@6/);
    // Both ends of each of the four walls, the chosen one first, with notes.
    expect(options(all)).toHaveLength(12);
    expect(all[1]).toContain(
      "(chosen by kitchen/from-corner; against a line's end)",
    );
    expect(all.at(-1)).toMatch(/--all$/);
    const n = options(all).length;
    const last = /at ([\d.,-]+) facing/.exec(all[n] ?? "")?.[1];
    const picked = await cli("pick", model, "base-cabinet@6", `${n}`, "--all");
    expect(picked.err).toBe("");
    expect(picked.out).toContain(`at ${last} in ${model}.`);
    expect((await cli("move", model, "x", "--all")).err).toContain(
      "--all is an option of add and pick only",
    );
  });

  it("refuses to move a wall cabinet over a window in its wall", async () => {
    // Wall furniture leaves windows clear (see the spec): `sm move` is the transform
    // intent every client uses.
    const model = join(dir, "window-clear.json");
    for (const args of [
      ["new", model, "--catalog", "kitchen", "--catalog", "architecture"],
      ["space", model, "room"],
      ["wall", model, "room", "w1", "--through", "0,-2", "--facing", "0,1"],
      ["place", model, "window", "--at", "2,1.5,-2"],
      ["place", model, "wall-cabinet@3", "--at", "0.5,1.45,-1.78"],
    ]) {
      const result = await cli(...args);
      expect(result.err).toBe("");
    }
    const over = await cli("move", model, "wall-cabinet-1", "--by", "1.5,0,0");
    expect(over.code).toBe(1);
    expect(over.err).toContain("covers-hole");
    expect(over.err).toContain("would cover window-1");
    const beside = await cli(
      "move",
      model,
      "wall-cabinet-1",
      "--by",
      "2.5,0,0",
    );
    expect(beside.err).toBe("");
  });

  it("deletes a section from the middle of a row, the row closing up behind it", async () => {
    // One delete for every client (see "Three intents" in the spec): the row's own
    // `deleted` lifecycle function closes it up, which `sm delete` used to skip. Lined up
    // by raw commands, sections with a bottom stand on the floor as a row (the owner,
    // 20 Dec 2026, the eighth slice of "Rows are entities"); older ones, with none, would
    // stay in no row.
    const model = join(dir, "row.json");
    await cli("new", model, "--catalog", "kitchen");
    const side = (id: string, connector: string) => ({ entity: id, connector });
    await cli(
      "apply",
      model,
      write("row-cmds.json", [
        ...["k1", "k2", "k3"].map((id) => ({
          type: "CreateEntity",
          id,
          instanceOf: "base-cabinet@4",
          ...(id === "k1" ? { transform: { position: [0, 0, 0] } } : {}),
        })),
        { type: "Connect", from: side("k2", "left"), to: side("k1", "right") },
        { type: "Connect", from: side("k3", "left"), to: side("k2", "right") },
      ]),
    );
    const before = worldTransform(loadModel(model).model, "k3").position[0];
    const deleted = await cli("delete", model, "k2");
    expect(deleted.err).toBe("");
    expect(deleted.out).toContain("Deleted k2 from");
    const m = loadModel(model).model;
    expect(m.entities.has("k2")).toBe(false);
    expect(worldTransform(m, "k1").position[0]).toBeCloseTo(0, 9);
    expect(worldTransform(m, "k3").position[0]).toBeCloseTo(before / 2, 9);
  });

  it("keeps the facing given with --yaw where a mate places a part, not a yaw of its own", async () => {
    // A pin of the right panel is the shelf's child, placed by its peg facing the other
    // way (yaw pi), with no transform: given that facing, it is not turned.
    const model = await newUnit();
    const pin = "shelf-1-pin-right-front";
    const before = worldTransform(loadModel(model).model, pin);
    const result = await cli(
      "move",
      model,
      pin,
      "--by",
      "0,0.032,0",
      "--yaw",
      String(Math.PI),
    );
    expect(result.err).toBe("");
    const after = worldTransform(loadModel(model).model, pin);
    expect(Math.abs(after.yaw ?? 0)).toBeCloseTo(Math.abs(before.yaw ?? 0), 9);
    expect(after.position[1]).toBeCloseTo(before.position[1] + 0.032, 9);
  });

  it("moves the whole unit, or a shelf within it with its pins", async () => {
    const model = await newUnit();
    expect((await cli("move", model, "unit", "--to", "1,0,0")).code).toBe(0);
    expect((await cli("get", model)).out).toContain(
      "shelf-1: 0.194 m above the floor",
    );

    const at = worldTransform(loadModel(model).model, "shelf-1");
    // Three rows up, relative to the unit, which is now at x = 1.
    const up = await cli(
      "move",
      model,
      "shelf-1",
      "--to",
      `${at.position[0] - 1},${at.position[1] + 0.096},${at.position[2]}`,
    );
    expect(up.err).toBe("");
    const text = (await cli("get", model)).out;
    expect(text).toContain("shelf-1: 0.290 m above the floor");
    expect(text).toContain("Incomplete: nothing");
    expect((await cli("history", model)).out).toContain(
      "Disconnect shelf-1-pin-left-front/peg -> panel-left/hole [2, 6]",
    );
  });

  it("lands a shelf put between hole rows on the nearest holes, by the landing", async () => {
    const model = await newUnit();
    const at = worldTransform(loadModel(model).model, "shelf-1");
    // A little more than half a row up: the row above is nearer than its own.
    const result = await cli(
      "move",
      model,
      "shelf-1",
      "--to",
      `${at.position[0]},${at.position[1] + 0.017},${at.position[2]}`,
    );
    expect(result.err).toBe("");
    const text = (await cli("get", model)).out;
    expect(text).toContain("shelf-1: 0.226 m above the floor");
    expect(text).toContain("Incomplete: nothing");
    // Where it landed is said, not where it was asked to go.
    expect(result.out).toMatch(/^Moved shelf-1 to \[/);
    expect(result.out).not.toContain(`${at.position[1] + 0.017}`);
  });

  it("takes one side panel off on purpose, leaving the pins open", async () => {
    const model = await newUnit();
    expect(
      (await cli("move", model, "panel-right", "--to", "1,0,0.288")).code,
    ).toBe(0);
    expect((await cli("get", model)).out).toContain(
      "shelf-1-pin-right-front: connector peg is not connected",
    );
  });

  it("refuses to move a panel of a bookcase placed from its template, but moves its shelf", async () => {
    const model = join(dir, "bookcase.json");
    await cli("new", model, "--catalog", "demo-shelf");
    // The example's unit, placed from bookcase@2: its panels, of the type the template
    // fills its slots with, fill the template's slots.
    const commands = (
      JSON.parse(readFileSync(example, "utf8")) as Record<string, unknown>[]
    ).map((c) => {
      if (c.type === "CreateEntity" && c.id === "unit")
        return { ...c, template: "bookcase@2" };
      if (c.type === "CreateEntity" && c.instanceOf === "side-panel@1")
        return { ...c, instanceOf: "side-panel@2" };
      if (c.type === "AddToGroup" && c.member === "panel-left")
        return { ...c, slot: "left" };
      if (c.type === "AddToGroup" && c.member === "panel-right")
        return { ...c, slot: "right" };
      return c;
    });
    const applied = await cli(
      "apply",
      model,
      write("bookcase.commands.json", commands),
    );
    expect(applied.err).toBe("");
    const before = readFileSync(model, "utf8");

    const refused = await cli(
      "move",
      model,
      "panel-right",
      "--to",
      "1,0,0.288",
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("held-by-template");
    expect(refused.err).toContain("Nothing was written");
    expect(readFileSync(model, "utf8")).toBe(before);
    const deleted = await cli("delete", model, "panel-left");
    expect(deleted.code).toBe(1);
    expect(deleted.err).toContain("held-by-template");
    expect(readFileSync(model, "utf8")).toBe(before);

    const at = worldTransform(loadModel(model).model, "shelf-1");
    const up = await cli(
      "move",
      model,
      "shelf-1",
      "--to",
      `${at.position[0]},${at.position[1] + 0.096},${at.position[2]}`,
    );
    expect(up.err).toBe("");
    const text = (await cli("get", model)).out;
    expect(text).toContain("shelf-1: 0.290 m above the floor");
    expect(text).toContain("Incomplete: nothing");
    expect((await cli("move", model, "unit", "--to", "1,0,0")).code).toBe(0);
    // Deleting the bookcase takes its panels, shelf and pins with it.
    const gone = await cli("delete", model, "unit");
    expect(gone.err).toBe("");
    expect((await cli("get", model)).out).not.toContain("panel-left");
  });

  it("keeps the way a part held by mates faces when moving it", async () => {
    const model = join(dir, "flat.json");
    await cli("new", model, "--catalog", "demo-shelf");
    const flat = (
      JSON.parse(readFileSync(example, "utf8")) as Record<string, unknown>[]
    )
      .filter((c) => c.type !== "SetParent")
      .map(({ parent: _parent, ...c }) => c);
    expect(
      (await cli("apply", model, write("flat.commands.json", flat))).code,
    ).toBe(0);
    // A pin in the right panel faces the other way (yaw pi). One row up, no --yaw.
    const pin = "shelf-1-pin-right-front";
    const at = worldTransform(loadModel(model).model, pin);
    expect(Math.abs(at.yaw)).toBeCloseTo(Math.PI, 9);
    const result = await cli(
      "move",
      model,
      pin,
      "--to",
      `${at.position[0]},${at.position[1] + 0.032},${at.position[2]}`,
    );
    expect(result.err).toBe("");
    const peg = loadModel(model)
      .model.entities.get(pin)
      ?.components.mates?.find((m) => m.connector === "peg");
    expect(peg?.other.at?.[1]).toBe(7);
  });

  it("reports misuse", async () => {
    const model = await newUnit();
    expect((await cli("move", model, "panel-left")).code).toBe(2);
    expect((await cli("move", model, "panel-left", "--to", "1,2")).code).toBe(
      2,
    );
    expect((await cli("move", model, "panel-left", "--to", "1,x,2")).code).toBe(
      2,
    );
    expect(
      (await cli("disconnect", model, "panel-left", "shelf-1/seat")).code,
    ).toBe(2);
    expect((await cli("delete", model, "ghost")).code).toBe(1);
    expect((await cli("get", model, "--to", "1,2,3")).code).toBe(2);
    expect((await cli("delete", model, "shelf-1", "--yaw", "1")).code).toBe(2);
    expect(
      (await cli("move", model, "panel-left", "--to", "1,0,2", "--by", "1,0,0"))
        .code,
    ).toBe(2);
    expect((await cli("move", model, "panel-left", "--by", "1,0")).code).toBe(
      2,
    );
    expect((await cli("get", model, "--by", "1,0,0")).code).toBe(2);
    expect((await cli("get", model, "--with", "shelf-1")).code).toBe(2);
  });

  it("moves a shelf held only by its pins only onto free pins", async () => {
    const model = join(dir, "flat.json");
    await cli("new", model, "--catalog", "demo-shelf");
    // The example without parents, as in phase 1: the shelf has no position of its own.
    const flat = (
      JSON.parse(readFileSync(example, "utf8")) as Record<string, unknown>[]
    )
      .filter((c) => c.type !== "SetParent")
      .map(({ parent: _parent, ...c }) => c);
    expect(
      (await cli("apply", model, write("flat.commands.json", flat))).code,
    ).toBe(0);
    // Asked into mid-air, it stays on the free pins nearest there: its own.
    const before = readFileSync(model, "utf8");
    const result = await cli("move", model, "shelf-1", "--to", "0,0.5,-2");
    expect(result.code).toBe(1);
    expect(result.err).toContain("in-place");
    expect(readFileSync(model, "utf8")).toBe(before);
  });
});

describe("rooms from the CLI", () => {
  async function room(): Promise<string> {
    const model = join(dir, "room.json");
    const steps = [
      ["new", model],
      ["space", model, "living", "--at", "1,0,2"],
      ["wall", model, "living", "w1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "living",
        "w2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "w1",
      ],
    ];
    for (const args of steps) {
      const result = await cli(...args);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
    }
    return model;
  }

  it("starts from a corner, open", async () => {
    const model = await room();
    const text = await cli("get", model);
    expect(text.out).toContain(
      "Space living: open\n  wall w1: open\n  wall w2: open",
    );
    // The space's planes and edges are told in its section, not one by one.
    expect(text.out).not.toContain("w2~w1\n");
    expect(
      worldTransform(loadModel(model).model, "living-floor").position,
    ).toEqual([1, 0, 2]);
  });

  it("closes the room with walls and a join, giving lengths and widths", async () => {
    const model = await room();
    for (const args of [
      [
        "wall",
        model,
        "living",
        "w3",
        "--through",
        "4,0",
        "--facing",
        "-1,0",
        "--meets",
        "w2",
      ],
      [
        "wall",
        model,
        "living",
        "w4",
        "--through",
        "0,3",
        "--facing",
        "0,-1",
        "--meets",
        "w3",
      ],
      ["join", model, "w4", "w1"],
    ]) {
      expect((await cli(...args)).code).toBe(0);
    }
    const text = await cli("get", model, "living");
    expect(text.out).toContain(
      [
        "Space living: closed",
        "  wall w1: 3 m",
        "  wall w2: 4 m",
        "  wall w3: 3 m",
        "  wall w4: 4 m",
        "  width w1 to w3: 4 m",
        "  width w2 to w4: 3 m",
      ].join("\n"),
    );
  });

  it("refuses what the domain's rules refuse, writing nothing", async () => {
    const model = await room();
    const before = readFileSync(model, "utf8");
    const joined = await cli("join", model, "w1", "w2");
    expect(joined.code).toBe(1);
    expect(joined.err).toContain("edge-exists");
    const facing = await cli(
      "wall",
      model,
      "living",
      "w9",
      "--through",
      "0,0",
      "--facing",
      "0,0",
    );
    expect(facing.err).toContain("no-facing");
    expect(readFileSync(model, "utf8")).toBe(before);
  });

  it("deletes a wall with its edges, and a space with all it holds", async () => {
    const model = await room();
    const wall = await cli("delete", model, "w1");
    expect(wall.out).toContain("Deleted w1 and w1~living-floor, w2~w1");
    expect((await cli("get", model)).out).toContain(
      "Space living: open\n  wall w2: open",
    );
    expect((await cli("delete", model, "living")).code).toBe(0);
    expect((await cli("get", model)).out).toBe("(empty model)");
  });

  it("takes --concave only with --meets, and room options only on their commands", async () => {
    const model = await room();
    expect(
      (
        await cli(
          "wall",
          model,
          "living",
          "w3",
          "--through",
          "1,0",
          "--facing",
          "1,1",
          "--concave",
        )
      ).err,
    ).toContain("--concave needs --meets");
    expect(
      (await cli("move", model, "w1", "--to", "0,0,0", "--facing", "1,0")).err,
    ).toContain("options of wall only");
  });
});

describe("doors and windows from the CLI", () => {
  /** A corner room with the door types: w2 is z = 0, its junction running along +x. */
  async function room(): Promise<string> {
    const model = join(dir, "openings.json");
    const steps = [
      ["new", model, "--catalog", "architecture"],
      ["space", model, "living"],
      ["wall", model, "living", "w1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "living",
        "w2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "w1",
      ],
    ];
    for (const args of steps) {
      const result = await cli(...args);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
    }
    return model;
  }

  it("places a door and windows, listed with their wall", async () => {
    const model = await room();
    // Placed as any part (since 18 Dec 2026): onto the wall nearest the point.
    const door = await cli("place", model, "door", "--at", "1,0,0.3");
    expect(door.err).toBe("");
    expect(door.out).toContain("Add door-1");
    expect(door.out).toContain(" at 1,0,0 ");
    expect(
      (await cli("place", model, "window", "--at", "3,1.5,0.3")).code,
    ).toBe(0);
    expect(
      (await cli("place", model, "window", "--at", "0.3,1.5,2")).code,
    ).toBe(0);
    expect((await cli("opening", "leave", model, "window-2")).code).toBe(0);
    const text = (await cli("get", model)).out;
    // Placed by a point, a part's middle goes nearest it: a window's, since `window@2`,
    // is half a centimetre behind the wall's face, as it was asked facing along w1.
    expect(text).toContain(
      [
        "  wall w1: open",
        "    window on its own window-2 at -1.995 m: 0.879 m by 1.319 m, 0.7 m up",
        "  wall w2: open",
        "    door door@2 door-1 at 1 m: 0.972 m by 2.019 m, 0 m up",
        "    window window-1 at 3 m: 0.879 m by 1.319 m, 0.7 m up",
      ].join("\n"),
    );
  });

  it("moves a window group up or down, and a window out of it", async () => {
    const model = await room();
    for (const x of ["1", "3", "2"]) {
      expect(
        (await cli("place", model, "window", "--at", `${x},1.5,0.3`)).code,
      ).toBe(0);
    }
    const [win1, win2, win3] = ["window-1", "window-2", "window-3"];
    const id = (name: string) => name;
    const group = "living-windows";
    const moved = await cli("opening", "move", model, group, "--sill", "0.9");
    expect(moved.err).toBe("");
    expect(
      worldTransform(loadModel(model).model, id(win2)).position[1],
    ).toBeCloseTo(0.9);
    expect(
      (await cli("opening", "move", model, group, "--along", "1")).err,
    ).toContain("window-group-along");
    // Slid by a distance, every window of the group goes along its wall.
    const slid = await cli("opening", "move", model, group, "--by", "0.2");
    expect(slid.err).toBe("");
    expect(slid.out).toContain(`Moved ${group}`);
    const after = loadModel(model).model;
    expect(worldTransform(after, id(win1)).position[0]).toBeCloseTo(1.2);
    expect(worldTransform(after, id(win2)).position[0]).toBeCloseTo(3.2);
    expect(
      (await cli("opening", "move", model, group, "--by", "-0.2")).code,
    ).toBe(0);
    expect(
      (await cli("opening", "move", model, win1, "--along", "1", "--by", "1"))
        .code,
    ).toBe(2);
    // One window moved up or down leaves the group; the others stay.
    expect(
      (await cli("opening", "move", model, win3, "--sill", "1.2")).code,
    ).toBe(0);
    expect(
      worldTransform(loadModel(model).model, id(win1)).position[1],
    ).toBeCloseTo(0.9);
    expect((await cli("get", model)).out).toContain(
      "    window on its own window-3 at 2 m",
    );
    // Moved as any part, up the wall, a window leaves its group too.
    expect((await cli("move", model, win2, "--by", "0.2,0.1,0")).code).toBe(0);
    const m = loadModel(model).model;
    expect(worldTransform(m, id(win1)).position[1]).toBeCloseTo(0.9);
    expect(worldTransform(m, id(win2)).position[0]).toBeCloseTo(3.2);
    expect(worldTransform(m, id(win2)).position[1]).toBeCloseTo(1);
    expect((await cli("get", model)).out).toContain(
      "    window on its own window-2 at 3.2 m",
    );
    // Deleting the group deletes the windows still in it.
    expect((await cli("delete", model, group)).code).toBe(0);
    const left = loadModel(model).model;
    expect(left.entities.has(win1)).toBe(false);
    expect(left.entities.has(win2)).toBe(true);
  });

  it("refuses what the rules refuse, and deletes an opening", async () => {
    const model = await room();
    expect((await cli("place", model, "door", "--at", "1,0,0.3")).code).toBe(0);
    // A window over the door's place goes nowhere on the wall.
    const over = await cli("place", model, "window", "--at", "1.2,1.5,0.3");
    expect(over.code).toBe(0);
    expect((await cli("get", model)).out).not.toContain(
      "window window-1 at 1.2 m",
    );
    expect(
      (await cli("opening", "move", model, "door-1", "--sill", "0.5")).err,
    ).toContain("door-on-floor");
    expect((await cli("delete", model, "door-1")).out).toContain("Deleted");
    expect((await cli("get", model)).out).not.toContain("door@2");
  });

  it("checks its arguments", async () => {
    const model = await room();
    expect(
      (await cli("opening", "door", model, "w2", "x", "--along", "1")).err,
    ).toContain("place a door or a window with place");
    expect((await cli("move", model, "w1", "--along", "1")).err).toContain(
      "options of opening only",
    );
  });
});

describe("moving a wall from the CLI", () => {
  it("moves a wall along the way it faces, as any part is moved, and refuses a turn", async () => {
    const model = join(dir, "walls.json");
    for (const args of [
      ["new", model, "--catalog", "architecture"],
      ["space", model, "living"],
      ["wall", model, "living", "w1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "living",
        "w2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "w1",
      ],
    ])
      expect((await cli(...args)).code).toBe(0);
    // w2 is z = 0, facing +z: the part along x is across it and left out.
    const moved = await cli("move", model, "w2", "--by", "0.3,0,0.5");
    expect(moved.err).toBe("");
    expect(moved.out).toContain("Moved w2 in ");
    const plane = loadModel(model).model.entities.get("w2")?.components.ext?.[
      "architecture/plane"
    ] as { offset: number };
    expect(plane.offset).toBeCloseTo(0.5, 9);
    const turned = await cli(
      "move",
      model,
      "w2",
      "--by",
      "0,0,0",
      "--yaw",
      "1",
    );
    expect(turned.err).toContain("not-turnable");
  });
});

describe("connecting rooms from the CLI", () => {
  /**
   * The commands that put door `id` of `type` in `wall` of `space`, mated with its
   * junction with the floor `along` it: as placing one does, with the id given.
   */
  const door = (
    model: string,
    id: string,
    type: string,
    space: string,
    wall: string,
    along: number,
  ) => [
    "apply",
    model,
    write(`${id}.json`, {
      commands: [
        { type: "CreateEntity", id, instanceOf: type },
        {
          type: "Connect",
          from: { entity: id, connector: "wall" },
          to: { entity: `${wall}~${space}-floor`, connector: "junction" },
          along,
        },
      ],
    }),
  ];

  /**
   * The living room's corner at the origin with door d1 in w2 (z = 0), and a hall's
   * corner far off with door d2 in h2.
   */
  async function rooms(): Promise<string> {
    const model = join(dir, "connect.json");
    const steps = [
      ["new", model, "--catalog", "architecture"],
      ["space", model, "living"],
      ["wall", model, "living", "w1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "living",
        "w2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "w1",
      ],
      door(model, "d1", "door@2", "living", "w2", 1),
      ["space", model, "hall", "--at", "10,0,10"],
      ["wall", model, "hall", "h1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "hall",
        "h2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "h1",
      ],
      door(model, "d2", "door-glass@2", "hall", "h2", 1),
    ];
    for (const args of steps) {
      const result = await cli(...args);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
    }
    return model;
  }

  it("moves the room not yet connected, whichever door comes first", async () => {
    const model = await rooms();
    expect((await cli("connect", model, "d1", "d2")).code).toBe(0);
    for (const args of [
      ["space", model, "study", "--at", "-20,0,0"],
      ["wall", model, "study", "s1", "--through", "0,0", "--facing", "1,0"],
      [
        "wall",
        model,
        "study",
        "s2",
        "--through",
        "0,0",
        "--facing",
        "0,1",
        "--meets",
        "s1",
      ],
      door(model, "d3", "door@2", "study", "s2", 1),
      door(model, "d4", "door@2", "living", "w1", -1),
    ]) {
      expect((await cli(...args)).code).toBe(0);
    }
    // The living room shares a door already, so the study moves to it.
    const result = await cli("connect", model, "d3", "d4");
    expect(result.err).toBe("");
    expect(result.out).toContain("Connected d3 and d4 as d3~d4 in ");
    expect(result.out).toContain("the room with d3 moved to face d4.");
  });

  it("names the doors as they were typed, by label too", async () => {
    const model = await rooms();
    const more = write("labelled.json", {
      commands: [
        {
          type: "CreateEntity",
          id: "d9",
          label: "Hall door",
          parent: "h1",
          instanceOf: "door@1",
          ext: { "architecture/opening": { plane: "h1", along: -1 } },
        },
      ],
    });
    expect((await cli("apply", model, more)).err).toBe("");
    const result = await cli("connect", model, "d1", "hall door");
    expect(result.err).toBe("");
    expect(result.out).toContain("the room with hall door moved to face d1.");
  });

  it("connects two rooms through their doors, told in the text output", async () => {
    const model = await rooms();
    const result = await cli("connect", model, "d1", "d2", "--depth", "0.15");
    expect(result.err).toBe("");
    expect(result.out).toContain("Connected d1 and d2 as d1~d2");
    expect(result.out).toContain("the room with d2 moved to face d1.");
    const text = (await cli("get", model)).out;
    expect(text).toContain(
      [
        "Storey storey-1 of building-1: living, hall",
        "  door d1 (living) matched with d2 (hall), 0.15 m deep",
      ].join("\n"),
    );
    const hall = loadModel(model).model.entities.get("hall");
    expect(hall?.components.parent).toBe("storey-1");
  });

  it("refuses moving a connected room, and takes a match apart by deleting it", async () => {
    const model = await rooms();
    await cli("connect", model, "d1", "d2");
    const moved = await cli("move", model, "hall", "--to", "1,0,1");
    expect(moved.code).not.toBe(0);
    expect(moved.err).toContain("room-connected");
    const apart = await cli("delete", model, "d1~d2");
    expect(apart.err).toBe("");
    expect(apart.out).toContain("Deleted d1~d2");
    const entities = loadModel(model).model.entities;
    expect(entities.has("d1")).toBe(true);
    expect(entities.has("d2")).toBe(true);
    expect((await cli("move", model, "hall", "--to", "1,0,1")).code).toBe(0);
  });

  it("deletes a matched door with its other side", async () => {
    const model = await rooms();
    await cli("connect", model, "d1", "d2");
    const deleted = await cli("delete", model, "d2");
    expect(deleted.out).toContain("Deleted d2 and d1, d1~d2");
  });

  it("takes a room out of its storey", async () => {
    const model = await rooms();
    await cli("connect", model, "d1", "d2");
    const left = await cli("connect", "leave", model, "hall");
    expect(left.err).toBe("");
    expect(left.out).toContain("Took hall out of its storey");
    const hall = loadModel(model).model.entities.get("hall");
    expect(hall?.components.parent).toBeUndefined();
  });

  it("refuses --depth elsewhere", async () => {
    const model = await rooms();
    expect((await cli("get", model, "--depth", "1")).err).toContain(
      "--depth is an option of connect only",
    );
  });
});
