import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publish } from "@space-model/products/publish";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Env, provenance, run } from "../src/index.js";
import { lookupCatalog } from "../src/model-file.js";

const example = fileURLToPath(
  new URL("../examples/shelving-unit.commands.json", import.meta.url),
);
const SERVER = "http://models.test";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "space-model-"));
  // An in-process server with a fixed clock: the CLI's requests go straight to the app.
  // It publishes the catalogs under /products/, as the real server does.
  const app = createApp(
    createHub(memoryStore(), { now: () => new Date("2026-12-12T09:30:15Z") }),
    { products: publish() },
  );
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    app.request(url, init),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

async function cli(env: Env, ...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(
    args,
    { out: (t) => out.push(t), err: (t) => err.push(t) },
    env,
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** The CLI against the in-process server. */
const sm = (...args: string[]) => cli({}, "--server", SERVER, ...args);

/** What the first action on a model made with only demo-shelf adds before it. */
const ADDED =
  "note: Add catalogs dining, living, kitchen, legs, accessories and architecture";

async function newUnit(): Promise<void> {
  expect((await sm("new", "unit", "--catalog", "demo-shelf")).code).toBe(0);
  const applied = await sm("apply", "unit", example);
  expect(applied.err).toBe(ADDED);
  expect(applied.code).toBe(0);
}

/** The shelf that the last attach made, by the id it printed. */
function idIn(out: string): string {
  const id = /\(([0-9A-HJKMNP-TV-Z]{26})\)/.exec(out)?.[1];
  if (!id) throw new Error(`no ULID in ${out}`);
  return id;
}

describe("the CLI against the server", () => {
  it("builds and describes the unit as from a local file", async () => {
    await newUnit();
    const text = await sm("get", "unit");
    expect(text.out).toContain("Bookcase (unit)");
    expect(text.out).toContain("shelf-3: 0.578 m above the floor (shelf@1)");
    expect(text.out.endsWith("Incomplete: nothing")).toBe(true);
    expect((await sm("get", "unit", "-o", "bom")).out).toBe(
      "12 × shelf-pin@1\n3 × shelf@1\n2 × side-panel@1",
    );
  });

  it("lists the history by action, with who did each", async () => {
    await newUnit();
    const lines = (await sm("history", "unit")).out.split("\n");
    expect(lines.slice(0, 10)).toEqual([
      "Set the scene (cli, 2026-12-12 09:30 UTC)",
      "   1  InstallCatalog demo-shelf",
      "Add catalogs dining, living, kitchen, legs, accessories and architecture (cli, 2026-12-12 09:30 UTC)",
      "   2  InstallCatalog dining",
      "   3  InstallCatalog living",
      "   4  InstallCatalog kitchen",
      "   5  InstallCatalog legs",
      "   6  InstallCatalog accessories",
      "   7  InstallCatalog architecture",
      expect.stringMatching(
        /^Apply .*shelving-unit\.commands\.json \(cli, 2026-12-12 09:30 UTC\)$/,
      ),
    ]);
    expect(lines[10]).toBe("   8  CreateEntity unit");
  });

  it("adds the catalogs the server offers that a model lacks, before its next action only", async () => {
    await newUnit();
    // Once added, nothing more is added: the next action says nothing of catalogs.
    const attached = await sm(
      "attach",
      "unit",
      "shelf",
      "panel-left/hole@2,15",
    );
    expect(attached.err).toBe("");
    // Reading and undoing never add them: undo would be blocked by a step it cannot take back.
    expect((await sm("new", "bare", "--catalog", "demo-shelf")).code).toBe(0);
    expect((await sm("get", "bare")).err).toBe("");
    expect((await sm("history", "bare")).out).not.toContain("Add catalogs");
    const undone = await sm("undo", "bare");
    expect(undone.err).not.toContain("Add catalogs");
    expect((await sm("history", "bare")).out).not.toContain("Add catalogs");
  });

  it("arranges the chairs of a dining set placed before its template named one, before the next action", async () => {
    expect((await sm("new", "dine", "--catalog", "dining")).code).toBe(0);
    // A dining-set@6, which names no arrangement for its chairs.
    expect(
      (await sm("place", "dine", "dining-set@6", "--at", "0,0,0")).code,
    ).toBe(0);
    const next = await sm("place", "dine", "chair@2", "--at", "4,0,4");
    expect(next.code).toBe(0);
    expect(next.err).toBe(
      "note: Arrange the chairs and benches of a dining set round their tables",
    );
    const after = await sm("place", "dine", "chair@2", "--at", "6,0,6");
    expect(after.err).toBe("");
  });

  it("says what it added even when the action itself is refused", async () => {
    expect((await sm("new", "bare", "--catalog", "demo-shelf")).code).toBe(0);
    const refused = await sm("delete", "bare", "nothing-here");
    expect(refused.code).toBe(1);
    expect(refused.err.split("\n")[0]).toBe(ADDED);
  });

  it("starts a model with any catalog the server offers, and names them when one is unknown", async () => {
    expect((await sm("new", "kitchen", "--catalog", "kitchen")).code).toBe(0);
    const unknown = await sm("new", "other", "--catalog", "nope");
    expect(unknown.code).toBe(1);
    expect(unknown.err).toBe(
      "error: unknown catalog nope (known: demo-shelf, dining, living, kitchen, legs, accessories, architecture)",
    );
  });

  it("says when the server's catalogs cannot be read", async () => {
    const app = createApp(createHub(memoryStore()));
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      app.request(url, init),
    );
    const made = await sm("new", "unit", "--catalog", "demo-shelf");
    expect(made.code).toBe(1);
    expect(made.err).toBe(
      `error: cannot read the catalogs on ${SERVER}: products: index.json: 404`,
    );
  });

  it("goes on with an action where the server publishes no catalogs, and says what was kept when it is refused", async () => {
    // One store served twice: with the catalogs published, and without, as an older server.
    const hub = createHub(memoryStore());
    const use = (app: ReturnType<typeof createApp>) =>
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
        app.request(url, init),
      );
    use(createApp(hub, { products: publish() }));
    expect((await sm("new", "unit", "--catalog", "demo-shelf")).code).toBe(0);
    use(createApp(hub));
    const applied = await sm("apply", "unit", example);
    expect(applied.code).toBe(0);
    expect(applied.err).toBe(
      `note: cannot read the catalogs on ${SERVER}: products: index.json: 404`,
    );
    use(createApp(hub, { products: publish() }));
    const rejected = await sm(
      "disconnect",
      "unit",
      "panel-left/hole@2,15",
      "shelf-1-pin-left-front/peg",
    );
    expect(rejected.code).toBe(1);
    const lines = rejected.err.split("\n");
    expect(lines[0]).toBe(ADDED);
    expect(lines.at(-1)).toBe(
      `The action was not written to unit on ${SERVER}; only the steps noted above were.`,
    );
  });

  it("answers a server given without a scheme with an error, not a crash", async () => {
    // The products SDK is set up only when catalogs are needed, so a bad address no
    // longer throws while the CLI picks its target.
    const result = await cli({}, "--server", "localhost:8787", "get", "unit");
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^error: .*localhost:8787/);
  });

  it("leaves out the catalogs an applied file installs itself", async () => {
    expect((await sm("new", "m", "--catalog", "demo-shelf")).code).toBe(0);
    const file = join(dir, "dining.json");
    writeFileSync(
      file,
      JSON.stringify([
        { type: "InstallCatalog", catalog: lookupCatalog("dining") },
      ]),
    );
    const applied = await sm("apply", "m", file);
    expect(applied.code).toBe(0);
    expect(applied.err).toBe(
      "note: Add catalogs living, kitchen, legs, accessories and architecture",
    );
    expect((await sm("history", "m")).out).toContain("InstallCatalog dining");
  });

  it("says which catalog the model lacks when listing places for an item in it", async () => {
    expect((await sm("new", "m", "--catalog", "demo-shelf")).code).toBe(0);
    const listed = await sm("add", "m", "table@3");
    expect(listed.code).toBe(1);
    expect(listed.err).toBe(
      `error: table@3 is in catalog dining, which m on ${SERVER} lacks; the next action that writes, such as sm place, adds it`,
    );
    expect((await sm("add", "m", "nothing@1")).err).toMatch(
      /^error: no type or template nothing@1/,
    );
    expect((await sm("history", "m")).out).not.toContain("Add catalogs");
  });

  it("names the application when it is not the actor, and leaves out what was not stamped", () => {
    const entry = {
      seq: 1,
      action: 1,
      label: "Add a box",
      command: { type: "Undo" as const },
      changes: [],
    };
    expect(
      provenance({
        ...entry,
        actor: "web-ab12",
        application: "web",
        at: "2026-12-12T14:03:59.999Z",
      }),
    ).toBe("web-ab12 in web, 2026-12-12 14:03 UTC");
    expect(provenance({ ...entry, actor: "web-ab12" })).toBe("web-ab12");
  });

  it("refuses a model that exists, one without catalogs, and one that does not", async () => {
    await newUnit();
    const again = await sm("new", "unit", "--catalog", "demo-shelf");
    expect(again.code).toBe(1);
    expect(again.err).toMatch(/unit on http:\/\/models\.test already exists/);
    expect((await sm("new", "empty")).code).toBe(2);
    const missing = await sm("get", "ghost");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no model ghost/);
  });

  it("attaches a shelf with its pins, giving it a ULID and a label", async () => {
    await newUnit();
    const attached = await sm(
      "attach",
      "unit",
      "shelf@1",
      "panel-left/hole@2,15",
    );
    expect(attached.err).toBe("");
    expect(attached.out).toMatch(
      /^Attached Shelf 1 \([0-9A-Z]{26}\) at panel-left\/hole@2,15 with 4 supporting parts in unit on/,
    );
    const id = idIn(attached.out);
    expect((await sm("get", "unit", "-o", "bom")).out).toBe(
      "16 × shelf-pin@1\n4 × shelf@1\n2 × side-panel@1",
    );
    // By its label, case ignored, or by its id.
    expect((await sm("get", "unit", "shelf 1")).out).toMatch(
      new RegExp(`^Shelf 1 \\(${id}\\): `),
    );
    expect((await sm("get", "unit", id)).code).toBe(0);
    const history = (await sm("history", "unit")).out;
    expect(history).toContain(
      "Attach Shelf 1 with 4 supporting parts (cli, 2026-12-12 09:30 UTC)",
    );
  });

  it("moves and deletes by label, and refuses a label two entities share", async () => {
    await newUnit();
    await sm("attach", "unit", "Shelf", "panel-left/hole@2,15");
    const deleted = await sm("delete", "unit", "Shelf 1");
    expect(deleted.err).toBe("");
    expect((await sm("get", "unit", "-o", "bom")).out).toBe(
      "12 × shelf-pin@1\n3 × shelf@1\n2 × side-panel@1",
    );

    expect((await sm("move", "unit", "Bookcase", "--to", "1,0,0")).code).toBe(
      0,
    );

    const twins = join(dir, "twins.json");
    writeFileSync(
      twins,
      JSON.stringify([
        { type: "CreateEntity", id: "a", label: "Twin" },
        { type: "CreateEntity", id: "b", label: "twin" },
      ]),
    );
    await sm("apply", "unit", twins);
    const ambiguous = await sm("delete", "unit", "Twin");
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.err).toMatch(/Twin names 2 entities; use an id: a, b/);
  });

  it("undoes and redoes the last action, whoever made it", async () => {
    await newUnit();
    await sm("attach", "unit", "shelf@1", "panel-left/hole@2,15");
    const undone = await sm("undo", "unit");
    expect(undone.err).toBe("");
    expect(undone.out).toMatch(
      /^Undo Attach Shelf 1 with 4 supporting parts in unit on/,
    );
    expect((await sm("get", "unit", "-o", "bom")).out).toContain("3 × shelf@1");
    expect((await sm("redo", "unit")).out).toMatch(/^Redo Attach Shelf 1/);
    expect((await sm("get", "unit", "-o", "bom")).out).toContain("4 × shelf@1");
  });

  it("reports what the core rejects, and changes nothing", async () => {
    await newUnit();
    const before = (await sm("history", "unit")).out;
    const rejected = await sm(
      "disconnect",
      "unit",
      "panel-left/hole@2,15",
      "shelf-1-pin-left-front/peg",
    );
    expect(rejected.code).toBe(1);
    expect(rejected.err).toContain("not-connected");
    expect(rejected.err).toContain("Nothing was written to unit on");
    expect((await sm("history", "unit")).out).toBe(before);
  });

  it("refuses a name the server would not take, before asking it", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await sm("get", "unit.json");
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/named with a-z, 0-9 and -/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes on what the server says when it answers with an error", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: "the disk is full" }, { status: 500 }),
    );
    const result = await sm("get", "unit");
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      "error: unit on http://models.test: the server answered 500: the disk is full",
    );
  });

  it("names entities by labels with slashes in connectors", async () => {
    await newUnit();
    const label = join(dir, "label.json");
    writeFileSync(
      label,
      JSON.stringify([
        { type: "CreateEntity", id: "side", label: "Panel 1/2" },
      ]),
    );
    await sm("apply", "unit", label);
    const result = await sm(
      "disconnect",
      "unit",
      "Panel 1/2/hole@2,6",
      "shelf-1-pin-left-front/peg",
    );
    // Found by its label: the core then says that entity, an untyped one, has no hole.
    expect(result.err).toContain("side has no connector hole");
    expect(result.err).not.toContain("expected entity/connector");
  });

  it("takes the server from SM_SERVER", async () => {
    const env = { SM_SERVER: SERVER };
    expect((await cli(env, "new", "m", "--catalog", "demo-shelf")).code).toBe(
      0,
    );
    expect((await sm("history", "m")).out).toContain(
      "Set the scene (cli, 2026-12-12 09:30 UTC)",
    );
  });

  it("says when the server cannot be reached", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("refused")));
    const result = await sm("get", "unit");
    expect(result.code).toBe(1);
    expect(result.err).toMatch(
      /cannot reach the server at http:\/\/models\.test/,
    );
  });
});

describe("the CLI on a local file", () => {
  it("attaches by type label, with readable ids", async () => {
    const model = join(dir, "unit.json");
    await cli({}, "new", model, "--catalog", "demo-shelf");
    await cli({}, "apply", model, example);
    const attached = await cli(
      {},
      "attach",
      model,
      "shelf",
      "panel-left/hole@2,15",
    );
    expect(attached.err).toBe("");
    expect(attached.out).toMatch(
      /^Attached shelf-4 at panel-left\/hole@2,15 with 4 supporting parts/,
    );
    expect((await cli({}, "get", model, "shelf-4")).code).toBe(0);
  });

  it("refuses undo and redo", async () => {
    const model = join(dir, "m.json");
    await cli({}, "new", model, "--catalog", "demo-shelf");
    for (const action of ["undo", "redo"]) {
      const result = await cli({}, action, model);
      expect(result.code).toBe(2);
      expect(result.err).toMatch(/needs a model on the server/);
    }
  });
});

describe("rooms on the server", () => {
  it("builds a corner the server validates with the architecture module", async () => {
    expect((await sm("new", "flat", "--catalog", "demo-shelf")).code).toBe(0);
    expect((await sm("space", "flat", "living")).code).toBe(0);
    expect(
      (
        await sm(
          "wall",
          "flat",
          "living",
          "w1",
          "--through",
          "0,0",
          "--facing",
          "1,0",
        )
      ).code,
    ).toBe(0);
    const corner = await sm(
      "wall",
      "flat",
      "living",
      "w2",
      "--through",
      "0,0",
      "--facing",
      "1,0",
      "--meets",
      "w1",
    );
    expect(corner.code).toBe(1);
    expect(corner.err).toContain("edge-parallel");
    expect(
      (
        await sm(
          "wall",
          "flat",
          "living",
          "w2",
          "--through",
          "0,0",
          "--facing",
          "0,1",
          "--meets",
          "w1",
        )
      ).code,
    ).toBe(0);
    expect((await sm("get", "flat")).out).toContain(
      "Space living: open\n  wall w1: open\n  wall w2: open",
    );
    expect((await sm("undo", "flat")).code).toBe(0);
    expect((await sm("get", "flat")).out).toContain(
      "Space living: open\n  wall w1: open",
    );
  });
});

describe("the models on the server", () => {
  it("lists them, and deletes one by name", async () => {
    expect((await sm("models")).out).toBe(`No models on ${SERVER}.`);
    await newUnit();
    expect((await sm("new", "other", "--catalog", "demo-shelf")).code).toBe(0);
    const listed = await sm("models");
    expect(listed.code).toBe(0);
    expect(listed.out.split("\n")).toEqual([
      "other  1 action, changed 2026-12-12 09:30 UTC",
      expect.stringMatching(
        /^unit {2}\d+ actions, changed 2026-12-12 09:30 UTC$/,
      ),
    ]);

    const deleted = await sm("delete-model", "unit");
    expect(deleted).toMatchObject({
      code: 0,
      out: `Deleted unit from ${SERVER}.`,
    });
    expect((await sm("models")).out).toMatch(/^other {2}/);
    expect((await sm("get", "unit")).code).toBe(1);

    const again = await sm("delete-model", "unit");
    expect(again.code).toBe(1);
    expect(again.err).toContain("there is no model called unit");
  });

  it("works on a server only, and refuses a name the server would not take", async () => {
    const local = await cli({}, "models");
    expect(local.code).toBe(2);
    expect(local.err).toContain("works on a server only");
    expect((await cli({}, "delete-model", "unit")).code).toBe(2);
    // SM_SERVER is enough.
    expect((await cli({ SM_SERVER: SERVER }, "models")).code).toBe(0);
    expect((await sm("delete-model", "Unit_1")).code).toBe(2);
    expect((await sm("models", "extra")).code).toBe(2);
  });

  it("says when the server cannot be reached", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("refused")));
    const res = await sm("models");
    expect(res.code).toBe(1);
    expect(res.err).toContain(`cannot reach the server at ${SERVER}: refused`);
  });
});
