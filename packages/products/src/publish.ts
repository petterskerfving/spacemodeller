// Publishes the registered catalogs and their assets as the static files the products
// SDK reads (see ./index.ts): the server serves them, a script writes them to a folder,
// and later a back office pushes them to a CDN. Runs in Node: it reads asset files and
// hashes them. The only module that imports the domain packages.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assetManifest as accessoriesAssets,
  accessoriesCatalog,
  assetsFolder as accessoriesFolder,
} from "@space-model/accessories";
import {
  assetManifest as architectureAssets,
  architectureCatalog,
  assetsFolder as architectureFolder,
} from "@space-model/architecture";
import type { Catalog, TypeRef } from "@space-model/core";
import {
  assetManifest as diningAssets,
  diningCatalog,
  assetsFolder as diningFolder,
} from "@space-model/dining";
import {
  assetManifest as kitchenAssets,
  kitchenCatalog,
  assetsFolder as kitchenFolder,
} from "@space-model/kitchen";
import {
  assetManifest as legsAssets,
  legsCatalog,
  assetsFolder as legsFolder,
} from "@space-model/legs";
import {
  assetManifest as livingAssets,
  livingCatalog,
  assetsFolder as livingFolder,
} from "@space-model/living";
import { catalogs as storageCatalogs } from "@space-model/storage";
import type {
  PublishedAsset,
  PublishedCatalog,
  PublishedIndex,
} from "./index.js";

/** A catalog to publish, with its assets' files. */
export interface Registered {
  readonly catalog: Catalog;
  readonly assets: readonly {
    readonly type: TypeRef;
    readonly purposes: readonly string[];
    readonly file: string;
  }[];
  /** The folder the asset files are in. */
  readonly folder?: URL;
}

/**
 * The catalogs on offer: every catalog of the domain packages, latest versions. Which
 * versions a solution or market gets is set in the back office later (see the spec).
 */
export const registered: readonly Registered[] = [
  ...Object.values(storageCatalogs).map((catalog) => ({
    catalog,
    assets: [],
  })),
  { catalog: diningCatalog, assets: diningAssets, folder: diningFolder },
  { catalog: livingCatalog, assets: livingAssets, folder: livingFolder },
  { catalog: kitchenCatalog, assets: kitchenAssets, folder: kitchenFolder },
  { catalog: legsCatalog, assets: legsAssets, folder: legsFolder },
  {
    catalog: accessoriesCatalog,
    assets: accessoriesAssets,
    folder: accessoriesFolder,
  },
  {
    catalog: architectureCatalog,
    assets: architectureAssets,
    folder: architectureFolder,
  },
];

const hash = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * The published files for `catalogs`, by path: each asset at its content hash, each
 * catalog version at a name with the hash of its contents, and the index naming them.
 */
export function publish(
  catalogs: readonly Registered[] = registered,
): Map<string, string | Uint8Array> {
  const files = new Map<string, string | Uint8Array>();
  const index: PublishedIndex["catalogs"][number][] = [];
  for (const { catalog, assets, folder } of catalogs) {
    const published: PublishedAsset[] = assets.map((asset) => {
      if (!folder) throw new Error(`${catalog.name}: assets without a folder`);
      const bytes = readFileSync(new URL(asset.file, folder));
      const ext = asset.file.split(".").pop() ?? "bin";
      const path = `assets/${hash(bytes)}.${ext}`;
      files.set(path, new Uint8Array(bytes));
      return { type: asset.type, purposes: asset.purposes, file: path };
    });
    const body: PublishedCatalog = { catalog, assets: published };
    const text = `${JSON.stringify(body)}\n`;
    const file = `catalogs/${catalog.name}.${hash(text)}.json`;
    files.set(file, text);
    index.push({ name: catalog.name, file });
  }
  files.set("index.json", `${JSON.stringify({ catalogs: index }, null, 2)}\n`);
  return files;
}
