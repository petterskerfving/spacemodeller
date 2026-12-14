import type { Catalog, LogEntry } from "@space-model/core";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchLog,
  follow,
  MissingModel,
  MODEL_NAME,
  open,
  type Remote,
  ServerError,
  send,
  start,
  url,
} from "../src/index.js";

// A catalog of its own, as the core's and the authoring layer's tests use: the client
// knows no domain.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [{ id: "box@1", label: "Box" }],
};
const scene = {
  label: "Set the scene",
  commands: [{ type: "InstallCatalog" as const, catalog }],
};
const remote: Remote = {
  server: "http://models.test/",
  model: "m",
  actor: "t",
  application: "test",
};

beforeEach(() => {
  const app = createApp(createHub(memoryStore()));
  vi.stubGlobal("fetch", (address: string, init?: RequestInit) =>
    app.request(address, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("the model server client", () => {
  it("addresses a model on a server, or relative to the page", () => {
    expect(url(remote, "/actions")).toBe(
      "http://models.test/api/models/m/actions",
    );
    expect(url({ model: "m", actor: "t", application: "test" })).toBe(
      "/api/models/m",
    );
  });

  it("starts a model once, then follows its log", async () => {
    expect(await fetchLog(remote)).toBeUndefined();
    expect((await start(remote, scene)).kind).toBe("accepted");
    expect((await start(remote, scene)).kind).toBe("stale");
    const entries = (await fetchLog(remote)) ?? [];
    expect(entries.map((e) => e.label)).toEqual(["Set the scene"]);
    expect(entries[0]?.application).toBe("test");
    const followed = follow("t", entries);
    expect(followed.model.types.has("box@1")).toBe(true);
    // The stamps the server set stay on the entries the client follows.
    expect(followed.log[0]?.application).toBe("test");
    expect(typeof followed.log[0]?.at).toBe("string");
  });

  it("returns the core's violations for a rejected action", async () => {
    await start(remote, scene);
    const sent = await send(remote, 1, {
      label: "Make a ghost",
      commands: [{ type: "CreateEntity", id: "g", instanceOf: "ghost@1" }],
    });
    expect(sent.kind).toBe("rejected");
    if (sent.kind === "rejected")
      expect(sent.violations[0]?.code).toBe("unknown-type");
  });

  it("tells a server error from a server that cannot be reached", async () => {
    const bad = { ...remote, model: "Not A Name" };
    expect(MODEL_NAME.test(bad.model)).toBe(false);
    const error = await fetchLog(bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerError);
    expect((error as ServerError).status).toBe(400);
    expect((error as ServerError).message).toMatch(/model names are a-z/);

    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("refused")));
    const down = await fetchLog(remote).catch((e: unknown) => e);
    expect(down).not.toBeInstanceOf(ServerError);
    const sent = await send(remote, 0, scene);
    expect(sent.kind === "rejected" && sent.violations[0]?.message).toBe(
      "The server cannot be reached",
    );
  });

  it("says every reason a log does not replay", () => {
    const broken: LogEntry[] = [
      {
        // The second entry, with no first one before it.
        seq: 2,
        actor: "t",
        action: 1,
        label: "Make a box",
        command: { type: "CreateEntity", id: "g" },
        changes: [],
      },
    ];
    expect(() => follow("t", broken)).toThrow(
      /The model's log does not replay: /,
    );
  });
});

describe("opening a model", () => {
  it("follows a model that exists, and never makes one that does not", async () => {
    const missing = await open(remote).catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(MissingModel);
    expect(missing).toMatchObject({
      model: "m",
      message: "There is no model called m on the server",
    });
    expect(await fetchLog(remote)).toBeUndefined();

    await start(remote, scene);
    const editor = await open(remote);
    expect(editor.log.map((e) => e.label)).toEqual(["Set the scene"]);
  });
});
