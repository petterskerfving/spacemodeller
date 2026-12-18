// Opening a shared model with the catalogs on offer, with the real server app in-process
// (see remote.test.ts): a model made before a catalog was offered gets what it lacks.

import { sceneAction } from "@space-model/authoring";
import { MissingModel, start } from "@space-model/client";
import {
  createProducts,
  type LoadedCatalog,
  mergeCatalogs,
} from "@space-model/products";
import { domainModules } from "@space-model/products/modules";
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
import { openWith } from "./opening.js";
import { demoSeed, gapsIn, placeOnFloorAt } from "./session.js";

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
      text: "Add catalogs dining, living, kitchen, accessories and architecture.",
    });
    expect(first.session.editor.model.types.has("chair@1")).toBe(true);
    const again = await openWith(loaded, remote("web-b"), newId);
    expect(again.notice).toBeUndefined();
    expect(labels(again)).toEqual([
      "Set the scene",
      "Add catalogs dining, living, kitchen, accessories and architecture",
    ]);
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
