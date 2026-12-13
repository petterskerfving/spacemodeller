// Where the view finds the asset drawn for a type: the furniture packages' manifests name
// the file, and Vite serves every GLB in their assets folders. Types without an asset are
// drawn as their envelope.

import type { TypeRef } from "@space-model/core";
import { assetFor as diningAsset } from "@space-model/dining";
import { assetFor as livingAsset } from "@space-model/living";

type Urls = Record<string, string>;

/** The URL of each GLB in a package's assets folder, by file name. */
function byFile(urls: Urls): Urls {
  return Object.fromEntries(
    Object.entries(urls).map(([path, url]) => [
      path.split("/").pop() ?? path,
      url,
    ]),
  );
}

const packages = [
  {
    assetFor: diningAsset,
    urls: byFile(
      import.meta.glob<string>(
        "../node_modules/@space-model/dining/assets/*.glb",
        {
          query: "?url",
          import: "default",
          eager: true,
        },
      ),
    ),
  },
  {
    assetFor: livingAsset,
    urls: byFile(
      import.meta.glob<string>(
        "../node_modules/@space-model/living/assets/*.glb",
        {
          query: "?url",
          import: "default",
          eager: true,
        },
      ),
    ),
  },
];

/** The real-time asset's URL for `type`, or undefined to draw its envelope box. */
export function assetUrl(type: TypeRef): string | undefined {
  for (const { assetFor, urls } of packages) {
    const file = assetFor(type, "real-time");
    if (file !== undefined) return urls[file];
  }
  return undefined;
}
