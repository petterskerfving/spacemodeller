// Opening a shared model with the catalogs on offer, with the real server app in-process
// (see remote.test.ts): a model made before a catalog was offered gets what it lacks.

import {
  type ActionResult,
  act,
  type Session,
  sceneAction,
  startSession,
} from "@space-model/authoring";
import { MissingModel, start } from "@space-model/client";
import type { Command } from "@space-model/core";
import {
  createProducts,
  type LoadedCatalog,
  mergeCatalogs,
} from "@space-model/products";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
} from "@space-model/products/modules";
import { publish } from "@space-model/products/publish";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { demoShelfCatalog } from "@space-model/storage";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { openWith } from "../src/opening.js";
import {
  demoSeed,
  gapsIn,
  placeOnFloorAt,
  startDemoSession,
} from "../src/session.js";

let loaded: readonly LoadedCatalog[];
beforeAll(async () => {
  loaded = await createProducts({ files: publish() }).catalogs();
});

beforeEach(() => {
  const app = createApp(createHub(memoryStore()));
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    app.request(url, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

let counter = 0;
const newId = () => `id-${++counter}`;
// With the domain modules, as the page opens one: the architecture catalog's door types
// carry its behaviours.
const remote = (actor: string) => ({
  model: "old",
  actor,
  application: "web",
  modules: domainModules,
});
const labels = (o: Awaited<ReturnType<typeof openWith>>) => [
  ...new Set(o.session.editor.log.map((e) => e.label)),
];

describe("opening a shared model", () => {
  it("adds the catalogs a model made with fewer lacks, as one step, once", async () => {
    // As a page before the products domain made it: the shelf catalog only.
    await start(remote("old-web"), sceneAction(demoShelfCatalog, demoSeed));
    const first = await openWith(loaded, remote("web-a"), newId);
    expect(first.notice).toEqual({
      tone: "ok",
      text: "Add catalogs dining, living, kitchen, legs, accessories and architecture.",
    });
    expect(first.session.editor.model.types.has("chair@1")).toBe(true);
    const again = await openWith(loaded, remote("web-b"), newId);
    expect(again.notice).toBeUndefined();
    expect(labels(again)).toEqual([
      "Set the scene",
      "Add catalogs dining, living, kitchen, legs, accessories and architecture",
    ]);
  });

  it("gives the store the view changes it through, following the stream, closed when the model is deleted", async () => {
    await start(remote("old-web"), sceneAction(demoShelfCatalog, demoSeed));
    let from = -1;
    let deleted = () => {};
    const opened = await openWith(
      loaded,
      remote("web-a"),
      newId,
      (_r, after, _entries, onDeleted) => {
        from = after;
        deleted = onDeleted;
        return () => {};
      },
    );
    expect(opened.store.view()).toBe(opened.session);
    expect(from).toBe(opened.session.editor.log.length);
    const closed: string[] = [];
    opened.store.subscribe({ closed: (why) => closed.push(why) });
    deleted();
    expect(closed).toEqual(["old was deleted on the server"]);
  });

  it("opens the local demo with a store of its own", async () => {
    const opened = await openWith(loaded, undefined, newId);
    expect(opened.store.view()).toBe(opened.session);
    expect(opened.store.pending()).toEqual([]);
  });

  it("never makes a model that does not exist", async () => {
    const missing = await openWith(loaded, remote("web-a"), newId).catch(
      (e: unknown) => e,
    );
    expect(missing).toBeInstanceOf(MissingModel);
    expect((await fetch("http://models.test/api/models/old")).status).toBe(404);
  });

  it("adds nothing to a model made with every catalog on offer", async () => {
    const every = loaded.map((l) => l.catalog);
    await start(
      remote("web-0"),
      sceneAction(
        mergeCatalogs(every.map((c) => c.name).join(", "), every),
        demoSeed,
      ),
    );
    const made = await openWith(loaded, remote("web-a"), newId);
    expect(made.notice).toBeUndefined();
    expect(labels(made)).toEqual(["Set the scene"]);
  });

  it("says so when adding the catalogs is refused", async () => {
    await start(remote("old-web"), sceneAction(demoShelfCatalog, demoSeed));
    // A catalog on offer that the core refuses: its template's anchor names no slot.
    const [shelf] = loaded;
    if (!shelf) throw new Error("no catalogs");
    const broken: LoadedCatalog = {
      catalog: {
        name: "broken",
        connectorKinds: {},
        types: [],
        templates: [
          {
            id: "ghost-set@1",
            anchor: "nowhere",
            slots: [
              {
                id: "a",
                categories: ["ghost"],
                transform: { position: [0, 0, 0] },
              },
            ],
          },
        ],
      },
      assetUrl: () => undefined,
    };
    const opened = await openWith([shelf, broken], remote("web-a"), newId);
    expect(opened.notice?.tone).toBe("error");
    expect(opened.notice?.text).toMatch(/Could not add the catalogs/);
    expect(labels(opened)).toEqual(["Set the scene"]);
  });

  it("opens a model the CLI made, with no bookcase, and places furniture in it", async () => {
    // As `sm new <model> --catalog demo-shelf --server` makes it: catalogs and nothing else.
    await start(remote("cli"), {
      label: "Set the scene",
      commands: [{ type: "InstallCatalog", catalog: demoShelfCatalog }],
    });
    const opened = await openWith(loaded, remote("web-a"), newId);
    const model = opened.session.editor.model;
    expect(model.entities.size).toBe(0);
    expect(gapsIn(model)).toEqual([]);
    const placed = placeOnFloorAt(opened.session, "dining-set@1", [1, 0, 1]);
    expect(placed.ok).toBe(true);
    if (placed.ok) expect(gapsIn(placed.session.editor.model)).toEqual([]);
  });
});

describe("opening a model with window groups made before they were selected first", () => {
  const done = (result: ActionResult): Session => {
    if (!result.ok)
      throw new Error(result.violations.map((v) => v.message).join("; "));
    return result.session;
  };
  /** The commands of a room with a window group, as made before 18 Dec 2026: unmarked. */
  function olderRoom(): Command[] {
    let s = startSession(architectureCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    s = done(addSpace(s, { id: "living" }));
    s = done(
      addWall(s, {
        space: "living",
        id: "w1",
        through: [0, 0],
        facing: [1, 0],
      }),
    );
    s = done(
      addWall(s, {
        space: "living",
        id: "w2",
        through: [0, 0],
        facing: [0, 1],
        meets: "w1",
      }),
    );
    s = done(
      addOpening(s, {
        wall: "w2",
        id: "win1",
        along: 1,
        kind: { window: true },
      }),
    );
    s = done(
      act(s, (editor) => {
        const unmark: Command = {
          type: "SetSelectsFirst",
          entity: "living-windows",
        };
        const result = editor.dispatch(unmark);
        return result.ok
          ? {
              ok: true,
              commands: [unmark],
              label: "Unmark",
              entity: "living-windows",
            }
          : result;
      }),
    );
    return s.editor.log.map((e) => e.command as Command);
  }

  it("marks them once, as one step", async () => {
    await start(remote("old-web"), {
      label: "Set the scene",
      commands: olderRoom(),
    });
    const first = await openWith(loaded, remote("web-a"), newId);
    expect(
      first.session.editor.model.entities.get("living-windows")?.components
        .selectsFirst,
    ).toBe(true);
    expect(labels(first)).toContain("Mark window group to be selected first");
    const again = await openWith(loaded, remote("web-b"), newId);
    expect(
      labels(again).filter((l) => l.startsWith("Mark window group")),
    ).toHaveLength(1);
  });
});

describe("opening a model with dining sets placed before their templates named an arrangement", () => {
  it("arranges their chairs round their tables once, as one step", async () => {
    // A dining-set@6, placed before it named its chairs' arrangement.
    const placed = placeOnFloorAt(
      startDemoSession({ seed: [] }),
      "dining-set@6",
      [0, 0, 0],
    );
    if (!placed.ok) throw new Error("not placed");
    const set = placed.step.entity;
    await start(remote("old-web"), {
      label: "Set the scene",
      commands: placed.session.editor.log.map((e) => e.command as Command),
    });
    const first = await openWith(loaded, remote("web-a"), newId);
    expect(
      first.session.editor.model.entities.get(`${set}.chair`)?.components
        .arrangement,
    ).toBe("around-anchor");
    expect(labels(first)).toContain(
      "Arrange the chairs and benches of a dining set round their tables",
    );
    const again = await openWith(loaded, remote("web-b"), newId);
    expect(
      labels(again).filter((l) => l.startsWith("Arrange the chairs")),
    ).toHaveLength(1);
  });
});

describe("opening a model with kitchen sections placed before rows were entities", () => {
  it("makes rows of them once, as one step", async () => {
    let s = startDemoSession({ seed: [] });
    const done = (r: ActionResult) => {
      if (!r.ok) throw new Error(r.violations.map((v) => v.message).join("; "));
      return r.session;
    };
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@3", [0, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@2", [0.9, 0, -1.5]));
    const parts = [...s.editor.model.entities.values()]
      .filter((e) => e.components.instanceOf?.includes("cabinet"))
      .map((e) => e.id);
    expect(parts).toHaveLength(2);
    // As they stood before rows were entities: placed by their mates, with no parent.
    const older: Command[] = parts.flatMap((entity) => [
      { type: "SetParent", entity },
      { type: "ClearTransform", entity },
    ]);
    await start(remote("old-web"), {
      label: "Set the scene",
      commands: [...s.editor.log.map((e) => e.command as Command), ...older],
    });
    const first = await openWith(loaded, remote("web-a"), newId);
    const model = first.session.editor.model;
    const rows = parts.map((p) => model.entities.get(p)?.components.parent);
    expect(rows[0]).toBeDefined();
    expect(rows[1]).toBe(rows[0]);
    expect(labels(first)).toContain(
      "Make a row of the parts lined up side by side",
    );
    const again = await openWith(loaded, remote("web-b"), newId);
    expect(
      labels(again).filter((l) => l.startsWith("Make a row")),
    ).toHaveLength(1);
  });
});
