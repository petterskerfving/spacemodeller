// Two browsers on one shared model, with the real server app in-process: `fetch` goes to
// Hono's `app.request`, so no port is opened. Events are not used here; a session that
// has not caught up plays a browser that has not heard of the other's change yet.

import { sceneAction } from "@space-model/authoring";
import type { ConnectorRef } from "@space-model/core";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { demoShelfCatalog } from "@space-model/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ulid } from "../src/ids.js";
import {
  catchUp,
  open,
  perform,
  type Remote,
  start,
  travel,
} from "../src/remote.js";
import {
  attach,
  bookcaseSeed,
  nudge,
  type Session,
  startDemoSession,
} from "../src/session.js";

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

let counter = 0;
const newId = () => `id-${++counter}`;

beforeEach(() => {
  const app = createApp(createHub(memoryStore()));
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    app.request(url, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function browser(
  actor: string,
): Promise<{ remote: Remote; session: Session }> {
  const remote = { model: "demo", actor, application: "web" };
  // The first browser starts the model; the second finds it started.
  await start(remote, sceneAction(demoShelfCatalog, bookcaseSeed));
  const editor = await open(remote);
  return { remote, session: startDemoSession({ actor, editor, newId }) };
}

describe("two browsers on one model", () => {
  it("starts the model with the scene once, and both follow the same log", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    expect(a.session.editor.log).toEqual(b.session.editor.log);
    expect(new Set(a.session.editor.log.map((e) => e.label))).toEqual(
      new Set(["Set the scene"]),
    );
  });

  it("sends an action as one batch that the other browser takes in", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    const done = await perform(
      a.remote,
      () => a.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    if (!done.ok) throw new Error(done.violations[0]?.message);
    expect(done.redone).toBe(false);
    const entries = done.session.editor.log.filter((e) => e.action === 2);
    expect(entries.length).toBeGreaterThan(1);
    expect(new Set(entries.map((e) => e.actor))).toEqual(new Set(["web-a"]));

    // B hears of it (as an event would bring it) and has the same model.
    const seen = catchUp(b.session, done.session.editor.log);
    expect(seen?.editor.model).toEqual(done.session.editor.model);
    // New parts have client-made ids and labels for people.
    const shelf = done.session.editor.model.entities.get(
      done.result.step.entity,
    );
    expect(shelf?.components.label).toBe("Shelf 1");
  });

  it("works an action out again when the other browser wrote first", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    const first = await perform(
      a.remote,
      () => a.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    expect(first.ok).toBe(true);
    // B has not heard of A's shelf, and adds one higher up.
    const second = await perform(
      b.remote,
      () => b.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 14)),
    );
    if (!second.ok) throw new Error(second.violations[0]?.message);
    expect(second.redone).toBe(true);
    const labels = [
      ...new Set(
        second.session.editor.log.map((e) => `${e.label} · ${e.actor}`),
      ),
    ];
    expect(labels).toEqual([
      "Set the scene · web-a",
      "Attach Shelf 1 with 4 supporting parts · web-a",
      // Worked out on the model with A's shelf, so it is the second shelf.
      "Attach Shelf 2 with 4 supporting parts · web-b",
    ]);
  });

  it("reports the core's refusal when the action no longer fits after catching up", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    await perform(
      a.remote,
      () => a.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    // B, unaware, puts a shelf in the same place.
    const clash = await perform(
      b.remote,
      () => b.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    expect(clash.ok).toBe(false);
    // B's session caught up anyway, so it now shows A's shelf.
    expect(clash.session.editor.log.length).toBeGreaterThan(
      b.session.editor.log.length,
    );
  });

  it("undoes the last action on the model, whoever did it, and redoes it", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    const added = await perform(
      a.remote,
      () => a.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    if (!added.ok) throw new Error("not added");
    const bSeen = catchUp(b.session, added.session.editor.log);
    if (!bSeen) throw new Error("not followed");
    expect(bSeen.editor.history.undo).toBe(
      "Attach Shelf 1 with 4 supporting parts",
    );

    const undone = await travel(b.remote, bSeen, "undo");
    if (!undone.ok) throw new Error(undone.violations[0]?.message);
    expect(undone.session.editor.model).toEqual(a.session.editor.model);
    expect(undone.session.editor.log.at(-1)).toMatchObject({
      actor: "web-b",
      label: "Undo Attach Shelf 1 with 4 supporting parts",
    });
    const redone = await travel(b.remote, undone.session, "redo");
    expect(redone.ok && redone.session.editor.model).toEqual(
      added.session.editor.model,
    );
  });

  it("does not retry undo when the other browser wrote first", async () => {
    const a = await browser("web-a");
    const b = await browser("web-b");
    const added = await perform(
      a.remote,
      () => a.session,
      (s) => attach(s, "shelf@1", hole("panel-left", 2, 6)),
    );
    if (!added.ok) throw new Error("not added");
    const bSeen = catchUp(b.session, added.session.editor.log);
    if (!bSeen) throw new Error("not followed");
    // A moves the shelf; B, unaware, presses undo meaning the attach.
    const moved = await perform(
      a.remote,
      () => added.session,
      (s) => nudge(s, added.result.step.entity, [0, 0.032, 0]),
    );
    expect(moved.ok).toBe(true);
    const result = await travel(b.remote, bSeen, "undo");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations[0]?.message).toContain(
      "undo again to undo Move Shelf 1",
    );
    expect(result.session.editor.log.length).toBe(
      moved.ok ? moved.session.editor.log.length : 0,
    );
  });
});

describe("client-made ids", () => {
  it("makes 26-character ULIDs that sort by time", () => {
    const early = ulid(1_000, () => new Uint8Array(16));
    const late = ulid(2_000, () => new Uint8Array(16).fill(255));
    expect(early).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(early < late).toBe(true);
    expect(ulid()).not.toBe(ulid());
  });
});
