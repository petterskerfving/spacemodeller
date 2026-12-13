// Before every test file: the catalogs on offer, loaded through the products SDK from
// files published in-process, as the page loads them from products/.

import { createProducts } from "@space-model/products";
import { publish } from "@space-model/products/publish";
import { setAssetCatalogs } from "./assets.js";
import { setDemoCatalogs } from "./session.js";

const loaded = await createProducts({ files: publish() }).catalogs();
setDemoCatalogs(loaded.map((l) => l.catalog));
setAssetCatalogs(loaded);
