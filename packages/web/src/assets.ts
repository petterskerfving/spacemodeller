// Where the view finds the asset drawn for a type: the products SDK knows each catalog's
// asset addresses, wherever they are served from. Types without an asset are drawn as
// their envelope.

import type { TypeRef } from "@space-model/core";
import { assetUrlIn, type LoadedCatalog } from "@space-model/products";

let loaded: readonly LoadedCatalog[] = [];

/** Sets the catalogs whose assets the view draws, once they have loaded. */
export function setAssetCatalogs(catalogs: readonly LoadedCatalog[]): void {
  loaded = catalogs;
}

/** The real-time asset's URL for `type`, or undefined to draw its envelope box. */
export function assetUrl(type: TypeRef): string | undefined {
  return assetUrlIn(loaded, type, "real-time");
}
