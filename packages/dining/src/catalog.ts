// The dining catalog, read from its JSON data.

import { type Catalog, parseCatalog } from "@space-model/core";
import diningJson from "../catalogs/dining.json" with { type: "json" };

/**
 * The dining table and chair, with their origin at the bottom centre and front at +z, and
 * the dining set template: the table anchoring it and a chair at each of six slots.
 */
export const diningCatalog: Catalog = parseCatalog(diningJson, "dining");
