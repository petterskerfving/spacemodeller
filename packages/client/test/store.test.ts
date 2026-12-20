// The local store: what a client changes a model only it has through, the same way it
// changes a shared one (see "One store, local or shared" in the spec).

import { type Session, startSession } from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import type { Catalog, Violation } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { createLocalStore, reusable } from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [
    {
      id: "box@1",
      label: "Box",
      categories: ["box"],
      envelope: { size: [1, 1, 1], min: [-0.5, 0, -0.5] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};
const scene = () => startSession(catalog, [], { actor: "me" });
const place = (x: number) => (s: Session) =>
  placeAt(s, "box@1", { position: [x, 0, 0] });
const count = (s: Session) => s.editor.model.entities.size;

describe("the local store", () => {
  it("works an intent out and keeps it at once, with nothing pending", async () => {
    const store = createLocalStore(scene());
    let changed = 0;
    store.subscribe({ changed: () => changed++ });
    const result = store.submit(place(0));
    expect(result.ok).toBe(true);
    expect(result.ok && result.session).toBe(store.view());
    expect(store.followed()).toBe(store.view());
    expect(store.pending()).toEqual([]);
    expect(count(store.view())).toBe(1);
    expect(changed).toBe(1);
    await store.idle();
  });

  it("changes nothing on a refusal", () => {
    const store = createLocalStore(scene());
    store.submit(place(0));
    const before = store.view();
    let changed = 0;
    store.subscribe({ changed: () => changed++ });
    expect(store.submit(place(0.5)).ok).toBe(false);
    expect(store.view()).toBe(before);
    expect(changed).toBe(0);
  });

  it("undoes and redoes through the core, at once, and says when there is nothing to", () => {
    const dropped: string[] = [];
    const store = createLocalStore(scene(), {
      dropped: (label, v: readonly Violation[]) =>
        dropped.push(`${label}: ${v[0]?.code}`),
    });
    store.travel("undo");
    expect(dropped).toEqual(["Undo: nothing-to-undo"]);
    store.submit(place(0));
    store.travel("undo");
    expect(count(store.view())).toBe(0);
    store.travel("redo");
    expect(count(store.view())).toBe(1);
    store.travel("redo");
    expect(dropped).toEqual(["Undo: nothing-to-undo", "Redo: nothing-to-redo"]);
  });

  it("keeps a result worked out on the view, and works it out again otherwise", () => {
    const store = createLocalStore(scene());
    const view = store.view();
    const worked = { on: view, result: place(0)(view) };
    let asked = 0;
    const intent = (s: Session) => {
      asked += 1;
      return place(0)(s);
    };
    expect(store.submit(intent, worked)).toBe(worked.result);
    expect(asked).toBe(0);
    // The view has moved on: the result worked out on the old one is not kept.
    const old = { on: view, result: place(3)(view) };
    const again = store.submit((s) => place(3)(s), old);
    expect(again).not.toBe(old.result);
    expect(count(store.view())).toBe(2);
  });

  it("refuses everything once closed, and says why", () => {
    const told: string[] = [];
    const store = createLocalStore(scene(), {
      closed: (why) => told.push(why),
      dropped: (label) => told.push(label),
    });
    store.close("Gone");
    store.close("Again");
    const refused = store.submit(place(0));
    expect(refused.ok ? [] : refused.violations.map((v) => v.message)).toEqual([
      "Gone",
    ]);
    store.travel("undo");
    expect(told).toEqual(["Gone", "Undo"]);
  });
});

describe("reusing a result worked out already", () => {
  it("is only for the session it was worked out on", () => {
    const s = scene();
    const result = place(0)(s);
    expect(reusable(s, { on: s, result })).toBe(result);
    expect(reusable(scene(), { on: s, result })).toBeUndefined();
    expect(reusable(s, undefined)).toBeUndefined();
  });
});
