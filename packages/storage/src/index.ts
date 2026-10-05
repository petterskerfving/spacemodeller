// Assembly domain: catalogs of real or invented part systems, as data.
import { type Catalog, parseCatalog } from "@space-model/core";
import demoShelfJson from "../catalogs/demo-shelf.json" with { type: "json" };

/**
 * Invented generic shelving system: a 32 mm hole lattice in the side panels, shelf pins
 * that plug into it, and shelves that rest on four pins.
 */
export const demoShelfCatalog: Catalog = parseCatalog(
  demoShelfJson,
  "demo-shelf",
);

/** The catalogs available by name, for tools that refer to them in files. */
export const catalogs: Readonly<Record<string, Catalog>> = {
  [demoShelfCatalog.name]: demoShelfCatalog,
};
