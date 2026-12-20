// Products domain: the SDK a client includes to reach catalogs and their assets. A client
// knows only this interface, never how catalogs are distributed: the source it reads
// from (a server, a CDN, files bundled in-process) is chosen when the SDK is set up. See
// "Products domain: catalogs behind an API" in the spec.
//
// What a source serves is static files that never change once published:
//   index.json                     the catalogs on offer, naming each one's file
//   catalogs/<name>.<hash>.json     a catalog version, with its assets' files
//   assets/<hash>.<ext>             an asset, addressed by its content hash
// This module imports no domain package; publishing the files is `./publish`'s job.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";

/** The index: the catalogs on offer, each by the path of its file. */
export interface PublishedIndex {
  readonly catalogs: readonly {
    readonly name: string;
    readonly file: string;
  }[];
}

/** An asset of a catalog: the type version, the purposes it serves, and its file. */
export interface PublishedAsset {
  readonly type: TypeRef;
  readonly purposes: readonly string[];
  /** Path from the root of the published files, such as "assets/<hash>.glb". */
  readonly file: string;
}

/** A catalog version's file: the catalog as the core reads it, and its assets. */
export interface PublishedCatalog {
  readonly catalog: unknown;
  readonly assets: readonly PublishedAsset[];
}

/** Where the SDK reads published files: their text, and the address an asset is at. */
export interface ProductsSource {
  text(path: string): Promise<string>;
  url(path: string): string;
}

/** A catalog on offer, loaded, with the addresses of its assets. */
export interface LoadedCatalog {
  readonly catalog: Catalog;
  /** The address of the asset for `type` and `purpose`, if the catalog has one. */
  assetUrl(type: TypeRef, purpose: string): string | undefined;
}

/** The products SDK. */
export interface Products {
  /** Every catalog on offer, loaded. */
  catalogs(): Promise<readonly LoadedCatalog[]>;
}

/** How a client sets up the SDK; its code never looks inside. */
export type ProductsConfig =
  /** Published files at a base URL, from a server or a CDN. */
  | { readonly url: string; readonly fetch?: typeof fetch }
  /** Published files already in hand, such as bundled or made in-process. */
  | {
      readonly files: ReadonlyMap<string, string | Uint8Array>;
      /** The address for an asset's path; by default the path itself. */
      readonly assetUrl?: (path: string) => string;
    };

/** Sets up the products SDK. */
export function createProducts(config: ProductsConfig): Products {
  return productsFrom(sourceFor(config));
}

function sourceFor(config: ProductsConfig): ProductsSource {
  if ("url" in config) {
    const base = config.url.endsWith("/") ? config.url : `${config.url}/`;
    const get = config.fetch ?? fetch;
    return {
      async text(path) {
        const response = await get(new URL(path, base));
        if (!response.ok) {
          throw new Error(`products: ${path}: ${response.status}`);
        }
        return response.text();
      },
      url: (path) => new URL(path, base).href,
    };
  }
  const { files } = config;
  return {
    async text(path) {
      const file = files.get(path);
      if (file === undefined) throw new Error(`products: no file ${path}`);
      return typeof file === "string" ? file : new TextDecoder().decode(file);
    },
    url: config.assetUrl ?? ((path) => path),
  };
}

/** The SDK over a source of published files. */
export function productsFrom(source: ProductsSource): Products {
  return {
    async catalogs() {
      const index = JSON.parse(
        await source.text("index.json"),
      ) as PublishedIndex;
      return Promise.all(
        index.catalogs.map(async ({ name, file }) => {
          const published = JSON.parse(
            await source.text(file),
          ) as PublishedCatalog;
          const catalog = parseCatalog(published.catalog, name);
          return {
            catalog,
            assetUrl(type: TypeRef, purpose: string) {
              const asset = published.assets.find(
                (a) => a.type === type && a.purposes.includes(purpose),
              );
              return asset ? source.url(asset.file) : undefined;
            },
          };
        }),
      );
    },
  };
}

/**
 * Several catalogs as one, for a model that uses them all: their connector kinds, types,
 * templates, checks, exchange groups and row types together, under `name`.
 */
export function mergeCatalogs(
  name: string,
  catalogs: readonly Catalog[],
): Catalog {
  const connectorKinds: Record<string, Catalog["connectorKinds"][string]> = {};
  for (const catalog of catalogs) {
    for (const [kind, definition] of Object.entries(catalog.connectorKinds)) {
      const existing = connectorKinds[kind];
      if (
        existing !== undefined &&
        JSON.stringify(existing) !== JSON.stringify(definition)
      ) {
        throw new Error(
          `${catalog.name}: connector kind ${kind} is already defined differently`,
        );
      }
      connectorKinds[kind] = definition;
    }
  }
  const checks = catalogs.flatMap((c) => c.checks ?? []);
  const exchangeGroups = catalogs.flatMap((c) => c.exchangeGroups ?? []);
  const rowTypes = catalogs.flatMap((c) => c.rowTypes ?? []);
  return {
    name,
    connectorKinds,
    types: catalogs.flatMap((c) => c.types),
    templates: catalogs.flatMap((c) => c.templates ?? []),
    ...(checks.length > 0 ? { checks } : {}),
    ...(exchangeGroups.length > 0 ? { exchangeGroups } : {}),
    ...(rowTypes.length > 0 ? { rowTypes } : {}),
  };
}

/** The address of the asset for `type` and `purpose` in any of `loaded`, if one has it. */
export function assetUrlIn(
  loaded: readonly LoadedCatalog[],
  type: TypeRef,
  purpose: string,
): string | undefined {
  for (const catalog of loaded) {
    const url = catalog.assetUrl(type, purpose);
    if (url !== undefined) return url;
  }
  return undefined;
}
