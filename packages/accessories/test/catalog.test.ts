import {
  type ActionResult,
  placeArticle,
  placeFree,
  placeOnTop,
  remove,
  removeRunPart,
  type Session,
  standsOnTops,
  startSession,
  topAt,
} from "@space-model/authoring";
import { type Catalog, createEditor, worldTransform } from "@space-model/core";
import { diningCatalog } from "@space-model/dining";
import { kitchenCatalog } from "@space-model/kitchen";
import { describe, expect, it } from "vitest";
import { accessoriesCatalog, assetManifest } from "../src/index.js";

const BOX = "accessory-box@1";

describe("the accessories catalog", () => {
  it("installs beside the dining and kitchen catalogs", () => {
    const editor = createEditor({ actor: "test" });
    for (const catalog of [diningCatalog, kitchenCatalog, accessoriesCatalog])
      expect(editor.install(catalog).ok, catalog.name).toBe(true);
    expect(standsOnTops(editor.model, BOX)).toBe(true);
  });

  it("has a placeholder box, an article standing on its bottom centre, with no asset yet", () => {
    const type = accessoriesCatalog.types.find((t) => t.id === BOX);
    expect(type?.categories).toEqual(["accessory"]);
    expect(type?.envelope).toEqual({
      size: [0.2, 0.3, 0.2],
      min: [-0.1, 0, -0.1],
    });
    expect(type?.connectors?.[0]).toMatchObject({
      name: "bottom",
      kind: "top-surface-bottom",
      frame: { position: [0, 0, 0] },
    });
    expect(accessoriesCatalog.connectorKinds["top-surface-bottom"]).toEqual({
      matesWith: ["top-surface"],
    });
    expect(assetManifest).toEqual([]);
  });
});

describe("accessories on tables and counters", () => {
  const catalog: Catalog = {
    name: "tops",
    connectorKinds: {
      ...diningCatalog.connectorKinds,
      ...kitchenCatalog.connectorKinds,
      ...accessoriesCatalog.connectorKinds,
    },
    types: [
      ...diningCatalog.types,
      ...kitchenCatalog.types,
      ...accessoriesCatalog.types,
    ],
  };

  function ok(result: ActionResult): Session {
    if (!result.ok)
      throw new Error(result.violations.map((v) => v.message).join("; "));
    return result.session;
  }

  /** A dining table at the origin and a row of a base cabinet and a stove 3 m off. */
  function scene(): Session {
    let n = 0;
    let session = startSession(catalog, [], {
      actor: "test",
      newId: (type) => `${type.split("@")[0]}-${++n}`,
    });
    session = ok(
      placeArticle(session, "table@1", { position: [0, 0, 0], yaw: 0 }),
    );
    session = ok(placeFree(session, "base-cabinet@1", [3, 0, 0]));
    return ok(placeFree(session, "stove@1", [3.86, 0, 0]));
  }

  it("stands on a dining table at its top, and on a cabinet at its counter", () => {
    let session = scene();
    const model = session.editor.model;
    const onTable = topAt(model, BOX, [0.3, 0, 0]);
    const onCounter = topAt(model, BOX, [3, 0, 0.2]);
    expect(onTable?.top.entity).toBe("table-1");
    expect(onCounter?.top.entity).toBe("base-cabinet-2");
    if (!onTable || !onCounter) return;
    session = ok(placeOnTop(session, BOX, onTable));
    session = ok(placeOnTop(session, BOX, onCounter));
    expect(
      worldTransform(session.editor.model, "accessory-box-4").position[1],
    ).toBeCloseTo(0.735, 9);
    expect(
      worldTransform(session.editor.model, "accessory-box-5").position[1],
    ).toBeCloseTo(0.84, 9);
  });

  it("does not stand on a stove", () => {
    expect(topAt(scene().editor.model, BOX, [3.86, 0, 0])).toBeUndefined();
  });

  it("goes with the section it stands on when that is taken out of its row", () => {
    let session = scene();
    const onCounter = topAt(session.editor.model, BOX, [3, 0, 0]);
    if (!onCounter) throw new Error("no counter");
    session = ok(placeOnTop(session, BOX, onCounter));
    const removed = removeRunPart(session, "base-cabinet-2");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const model = removed.session.editor.model;
    expect(model.entities.has("accessory-box-4")).toBe(false);
    expect(model.entities.has("stove-3")).toBe(true);
  });

  it("goes with the table it stands on", () => {
    let session = scene();
    const onTable = topAt(session.editor.model, BOX, [0, 0, 0]);
    if (!onTable) throw new Error("no table top");
    session = ok(placeOnTop(session, BOX, onTable));
    const removed = remove(session, "table-1");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.session.editor.model.entities.has("accessory-box-4")).toBe(
      false,
    );
  });
});
