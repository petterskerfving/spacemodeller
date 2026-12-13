// Where the view finds the asset drawn for a type: the dining package's manifest names
// the file, and Vite serves it. Types without an asset are drawn as their envelope.

import type { TypeRef } from "@space-model/core";
import { assetFor } from "@space-model/dining";
import chairUrl from "@space-model/dining/assets/chair.glb?url";
import tableUrl from "@space-model/dining/assets/table.glb?url";

/** The URL of each asset file the view can draw, by its name in the manifest. */
const urls: Readonly<Record<string, string>> = {
  "chair.glb": chairUrl,
  "table.glb": tableUrl,
};

/** The real-time asset's URL for `type`, or undefined to draw its envelope box. */
export function assetUrl(type: TypeRef): string | undefined {
  const file = assetFor(type, "real-time");
  return file === undefined ? undefined : urls[file];
}
