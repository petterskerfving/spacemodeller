import {
  type Catalog,
  type Command,
  createEditor,
  type Editor,
} from "@space-model/core";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createModels,
  fetchLog,
  follow,
  ModelsError,
  stepsOf,
} from "../src/index.js";

// A catalog of its own: the client knows no domain.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [{ id: "box@1", label: "Box" }],
};
const box = (id: string, x = 0): Command => ({
  type: "CreateEntity",
  id,
  instanceOf: "box@1",
  transform: { position: [x, 0, 0] },
});
const server = "http://models.test";
const author = { actor: "web-a", application: "web" };

/** A model built locally, as the web view's local demo is: four actions, one undone. */
function local(): Editor {
  const editor = createEditor({ actor: "web" });
  editor.dispatchAction({
    label: "Set the scene",
    commands: [{ type: "InstallCatalog", catalog }],
  });
  editor.dispatchAction({
    label: "Add two",
    commands: [box("a"), box("b", 2)],
  });
  editor.dispatchAction({ label: "Add c", commands: [box("c", 4)] });
  editor.undo();
  return editor;
}

let fetchHere: (address: string, init?: RequestInit) => Promise<Response>;

beforeEach(() => {
  const app = createApp(createHub(memoryStore()));
  fetchHere = async (address, init) => app.request(address, init);
  vi.stubGlobal("fetch", (address: string, init?: RequestInit) =>
    fetchHere(address, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("the steps of a log", () => {
  it("gives each action once, with its label and commands, and undo and redo as such", () => {
    const editor = local();
    editor.redo();
    expect(
      stepsOf(editor.log).map((s) =>
        "history" in s ? s.history : `${s.label} (${s.commands.length})`,
      ),
    ).toEqual([
      "Set the scene (1)",
      "Add two (2)",
      "Add c (1)",
      "undo",
      "redo",
    ]);
  });

  it("keeps two actions apart even when they have the same label", () => {
    const editor = createEditor({ actor: "web" });
    editor.dispatchAction({
      label: "Set the scene",
      commands: [{ type: "InstallCatalog", catalog }],
    });
    editor.dispatchAction({ label: "Add", commands: [box("a")] });
    editor.dispatchAction({ label: "Add", commands: [box("b", 2)] });
    expect(stepsOf(editor.log)).toHaveLength(3);
  });
});

describe("the models SDK", () => {
  it("saves a local log as a new model with the same actions, labels and undo", async () => {
    const models = createModels({ server });
    const editor = local();
    const progress: string[] = [];
    const saved = await models.save("kitchen", editor.log, author, (n, of) =>
      progress.push(`${n}/${of}`),
    );
    expect(saved).toEqual({ ok: true, actions: 4 });
    expect(progress).toEqual(["1/4", "2/4", "3/4", "4/4"]);

    const remote = { server, model: "kitchen", ...author };
    const entries = (await fetchLog(remote)) ?? [];
    expect(entries.map((e) => e.label)).toEqual(editor.log.map((e) => e.label));
    expect(new Set(entries.map((e) => e.actor))).toEqual(new Set(["web-a"]));
    // The same model, ids included, and the same undo and redo to come.
    const shared = follow("web-b", entries);
    expect([...shared.model.entities.keys()].sort()).toEqual(
      [...editor.model.entities.keys()].sort(),
    );
    expect(shared.history).toEqual(editor.history);
  });

  it("lists the models with their number of actions, and deletes one", async () => {
    const models = createModels({ server });
    expect(await models.list()).toEqual([]);
    await models.save("zeta", local().log, author);
    await models.save("alpha", local().log.slice(0, 1), author);
    const listed = await models.list();
    expect(listed.map(({ name, actions }) => ({ name, actions }))).toEqual([
      { name: "alpha", actions: 1 },
      { name: "zeta", actions: 4 },
    ]);
    expect(listed.every((m) => typeof m.changed === "string")).toBe(true);

    expect(await models.remove("zeta")).toBe(true);
    expect(await models.remove("zeta")).toBe(false);
    expect((await models.list()).map((m) => m.name)).toEqual(["alpha"]);
  });

  it("refuses a name that is taken, or not a name, and writes nothing", async () => {
    const models = createModels({ server });
    await models.save("kitchen", local().log, author);
    const before = await fetchLog({ server, model: "kitchen", ...author });

    const taken = await models.save("kitchen", local().log, author);
    expect(taken).toMatchObject({ ok: false, reason: "taken" });
    expect(await fetchLog({ server, model: "kitchen", ...author })).toEqual(
      before,
    );
    expect(await models.save("My Kitchen", local().log, author)).toMatchObject({
      ok: false,
      reason: "name",
    });
    expect(await models.save("empty", [], author)).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect((await models.list()).map((m) => m.name)).toEqual(["kitchen"]);
  });

  it("stops where the server could not be reached, keeping what was saved", async () => {
    const models = createModels({ server });
    const reach = fetchHere;
    let posts = 0;
    fetchHere = (address, init) =>
      init?.method === "POST" && ++posts >= 3
        ? Promise.reject(new TypeError("refused"))
        : reach(address, init);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const saving = models.save("kitchen", local().log, author);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    const saved = await saving;
    expect(saved).toMatchObject({
      ok: false,
      reason: "stopped",
      saved: 2,
      total: 4,
    });
    fetchHere = reach;
    expect(await models.list()).toEqual([
      expect.objectContaining({ name: "kitchen", actions: 2 }),
    ]);
  });

  it("carries on when only an answer was lost, saving each action once", async () => {
    const models = createModels({ server });
    const reach = fetchHere;
    let posts = 0;
    fetchHere = async (address, init) => {
      const res = await reach(address, init);
      // The first makes the model: its answer lost, the name is not taken by another.
      if (init?.method === "POST" && [1, 4].includes(++posts))
        throw new TypeError("cut off");
      return res;
    };
    const saved = await models.save("kitchen", local().log, author);
    expect(saved).toEqual({ ok: true, actions: 4 });
    fetchHere = reach;
    expect(await models.list()).toEqual([
      expect.objectContaining({ name: "kitchen", actions: 4 }),
    ]);
  });

  it("says what the server answered when it fails, and lets fetch's error through", async () => {
    const models = createModels({ server });
    fetchHere = async () =>
      new Response(JSON.stringify({ error: "disk full" }), { status: 500 });
    const error = await models.list().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelsError);
    expect(error).toMatchObject({ status: 500, message: "disk full" });
    fetchHere = () => Promise.reject(new TypeError("refused"));
    await expect(models.remove("x")).rejects.toThrow("refused");
  });
});
