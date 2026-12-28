// Saving the local demo as a shared model and opening it again, with the real server app
// in-process: `fetch` goes to Hono's `app.request`, so no port is opened.

import type { ConnectorRef } from "@space-model/core";
import { domainModules } from "@space-model/products/modules";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeModel } from "../src/ModelsSection.js";
import { createModels, fetchLog, follow } from "../src/remote.js";
import {
  attach,
  bookcaseSeed,
  startDemoSession,
  undo,
} from "../src/session.js";

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

beforeEach(() => {
  const app = createApp(createHub(memoryStore()));
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    app.request(url, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("saving the local demo", () => {
  it("gives a shared model with the same parts, steps and undo", async () => {
    let session = startDemoSession({ seed: bookcaseSeed });
    for (const row of [6, 12]) {
      const done = attach(session, "shelf@1", hole("panel-left", 2, row));
      if (!done.ok) throw new Error(done.violations[0]?.message);
      session = done.session;
    }
    session = undo(session);
    expect(session.editor.log.at(-1)?.command.type).toBe("Undo");

    const models = createModels();
    const author = { actor: "web-ab12", application: "web" };
    const saved = await models.save("kitchen", session.editor.log, author);
    expect(saved).toMatchObject({ ok: true });

    const remote = { model: "kitchen", ...author };
    const shared = follow(
      "web-cd34",
      (await fetchLog(remote)) ?? [],
      domainModules,
    );
    expect(shared.model.entities).toEqual(session.editor.model.entities);
    expect(shared.log.map((e) => e.label)).toEqual(
      session.editor.log.map((e) => e.label),
    );
    expect(shared.history).toEqual(session.editor.history);
    expect(await models.list()).toEqual([
      expect.objectContaining({ name: "kitchen" }),
    ]);
  });
});

describe("the list of models", () => {
  it("says how many actions a model has and when it last changed", () => {
    expect(describeModel({ name: "a", actions: 1 })).toBe("1 action");
    expect(
      describeModel(
        { name: "a", actions: 12, changed: "2026-12-14T15:30:00.000Z" },
        (iso) => iso.slice(0, 10),
      ),
    ).toBe("12 actions · 2026-12-14");
  });
});
