import { readFileSync } from "node:fs";
import { diningCatalog } from "@space-model/dining";
import { demoShelfCatalog } from "@space-model/storage";
import { describe, expect, it } from "vitest";
import {
  assetUrlIn,
  createProducts,
  mergeCatalogs,
  type PublishedIndex,
} from "../src/index.js";
import { publish, registered } from "../src/publish.js";

const files = publish();
const products = createProducts({ files });

describe("publishing", () => {
  it("names every registered catalog in the index", () => {
    const index = JSON.parse(
      files.get("index.json") as string,
    ) as PublishedIndex;
    expect(index.catalogs.map((c) => c.name)).toEqual(
      registered.map((r) => r.catalog.name),
    );
  });

  it("puts each asset at its content hash, so the same bytes get the same path", () => {
    const assets = [...files.keys()].filter((p) => p.startsWith("assets/"));
    expect(assets.length).toBeGreaterThan(0);
    for (const path of assets)
      expect(path).toMatch(/^assets\/[0-9a-f]{16}\.glb$/);
    expect(publish().get(assets[0] ?? "")).toEqual(files.get(assets[0] ?? ""));
  });

  it("gives a changed catalog a new file and leaves the old one as it was", () => {
    const changed = publish([
      {
        catalog: {
          ...demoShelfCatalog,
          types: demoShelfCatalog.types.slice(1),
        },
        assets: [],
      },
    ]);
    const before = [...files.keys()].find((p) =>
      p.startsWith("catalogs/demo-shelf."),
    );
    const after = [...changed.keys()].find((p) =>
      p.startsWith("catalogs/demo-shelf."),
    );
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });
});

describe("the SDK", () => {
  it("loads every catalog on offer, as the core reads it", async () => {
    const loaded = await products.catalogs();
    expect(loaded.map((l) => l.catalog.name)).toEqual([
      "demo-shelf",
      "dining",
      "living",
      "kitchen",
      "legs",
      "accessories",
      "architecture",
    ]);
    expect(loaded[1]?.catalog).toEqual(diningCatalog);
  });

  it("gives an asset's address, and its bytes are the domain package's file", async () => {
    const loaded = await products.catalogs();
    const path = assetUrlIn(loaded, "chair@1", "real-time");
    expect(path).toMatch(/^assets\//);
    const original = readFileSync(
      new URL("../../dining/assets/chair.glb", import.meta.url),
    );
    expect(files.get(path ?? "")).toEqual(new Uint8Array(original));
    expect(assetUrlIn(loaded, "shelf@1", "real-time")).toBeUndefined();
  });

  it("reads the same files over HTTP, knowing only a base URL", async () => {
    const fetched: string[] = [];
    const over = createProducts({
      url: "https://cdn.example/products/",
      fetch: (async (input: URL) => {
        const path = input.pathname.replace("/products/", "");
        fetched.push(path);
        const file = files.get(path);
        return file === undefined
          ? new Response("", { status: 404 })
          : new Response(file);
      }) as typeof fetch,
    });
    const loaded = await over.catalogs();
    expect(fetched[0]).toBe("index.json");
    expect(assetUrlIn(loaded, "chair@1", "real-time")).toMatch(
      /^https:\/\/cdn\.example\/products\/assets\/[0-9a-f]{16}\.glb$/,
    );
  });

  it("merges catalogs for a model that uses them all", async () => {
    const loaded = await products.catalogs();
    const merged = mergeCatalogs(
      "all",
      loaded.map((l) => l.catalog),
    );
    expect(merged.types.length).toBe(
      loaded.reduce((n, l) => n + l.catalog.types.length, 0),
    );
    expect(merged.templates?.map((t) => t.id)).toContain("lounge@1");
  });

  it("merges the row types of catalogs, leaving them out where none has any", () => {
    const a = {
      name: "a",
      connectorKinds: {},
      types: [],
      rowTypes: [{ id: "a/row@1" }],
    };
    const b = { name: "b", connectorKinds: {}, types: [] };
    expect(mergeCatalogs("ab", [a, b]).rowTypes).toEqual([{ id: "a/row@1" }]);
    expect(mergeCatalogs("bb", [b, b]).rowTypes).toBeUndefined();
  });

  it("refuses to merge a connector kind two catalogs define differently", () => {
    const a = {
      name: "a",
      connectorKinds: { hole: { matesWith: ["pin"] } },
      types: [],
    };
    const b = {
      name: "b",
      connectorKinds: { hole: { matesWith: ["peg"] } },
      types: [],
    };
    expect(() => mergeCatalogs("ab", [a, b])).toThrow(
      /hole is already defined differently/,
    );
    expect(mergeCatalogs("aa", [a, a]).connectorKinds).toEqual(
      a.connectorKinds,
    );
  });
});
