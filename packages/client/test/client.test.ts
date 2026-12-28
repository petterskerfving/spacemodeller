import type { Catalog, Command, LogEntry } from "@space-model/core";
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
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const sending = send(remote, 0, scene);
      await vi.advanceTimersByTimeAsync(10_000);
      const sent = await sending;
      expect(sent.kind === "rejected" && sent.violations[0]?.message).toMatch(
        /^The server cannot be reached; it may have kept it/,
      );
    } finally {
      vi.useRealTimers();
    }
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

describe("a write whose answer is lost", () => {
  const box = (id: string): { label: string; commands: Command[] } => ({
    label: `Add ${id}`,
    commands: [
      { type: "CreateEntity", id, instanceOf: "box@1" },
      {
        type: "MoveEntity",
        entity: id,
        transform: { position: [1, 0, 0] },
      },
    ],
  });
  const labels = async () => [
    ...new Set(((await fetchLog(remote)) ?? []).map((e) => e.label)),
  ];
  /**
   * Loses the next `times` writes: the server takes them and the answer is lost, or with
   * "request" they never reach it. `then` runs after each.
   */
  function lose(
    what: "answer" | "request",
    times = 1,
    then: () => Promise<unknown> = async () => {},
  ) {
    const reach = fetch;
    let left = times;
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      if (init?.method !== "POST" || left === 0) return reach(address, init);
      left -= 1;
      if (what === "answer") await reach(address, init);
      const rest = left;
      left = 0;
      await then();
      left = rest;
      throw new TypeError("Failed to fetch");
    });
  }
  const theirs = async () => {
    const after = (await fetchLog(remote))?.length ?? 0;
    await send({ ...remote, actor: "other" }, after, box("theirs"));
  };

  beforeEach(async () => {
    await start(remote, scene);
  });

  it("is accepted, and kept once, when the server had taken it", async () => {
    lose("answer");
    const sent = await send(remote, 1, box("a"));
    expect(sent.kind).toBe("accepted");
    if (sent.kind !== "accepted") return;
    expect(sent.entries.map((e) => [e.seq, e.label])).toEqual([
      [2, "Add a"],
      [3, "Add a"],
    ]);
    expect(await labels()).toEqual(["Set the scene", "Add a"]);
    expect(await fetchLog(remote)).toHaveLength(3);
  });

  it("is sent again when it never reached the server", async () => {
    lose("request", 2);
    expect((await send(remote, 1, box("a"))).kind).toBe("accepted");
    expect(await fetchLog(remote)).toHaveLength(3);
  });

  it("gives only its own entries when others wrote after it", async () => {
    lose("answer", 1, theirs);
    const sent = await send(remote, 1, box("a"));
    expect(sent.kind).toBe("accepted");
    if (sent.kind === "accepted")
      expect(sent.entries.map((e) => e.seq)).toEqual([2, 3]);
    expect(await labels()).toEqual(["Set the scene", "Add a", "Add theirs"]);
  });

  it("is stale when it never arrived and others wrote first", async () => {
    lose("request", 1, theirs);
    const sent = await send(remote, 1, box("a"));
    expect(sent.kind).toBe("stale");
    expect(await labels()).toEqual(["Set the scene", "Add theirs"]);
  });

  it("undoes once, not twice", async () => {
    await send(remote, 1, box("a"));
    await send(remote, 3, box("b"));
    lose("answer");
    const sent = await send(remote, 5, { history: "undo" });
    expect(sent.kind).toBe("accepted");
    expect(await labels()).toEqual([
      "Set the scene",
      "Add a",
      "Add b",
      "Undo Add b",
    ]);
  });

  it("says that it may have been kept when no answer ever comes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      lose("answer", 100);
      const sending = send(remote, 1, box("a"));
      await vi.advanceTimersByTimeAsync(10_000);
      const sent = await sending;
      expect(sent.kind).toBe("rejected");
      if (sent.kind !== "rejected") return;
      expect(sent.violations[0]?.code).toBe("no-answer");
      expect(sent.violations[0]?.message).toContain("may have kept it");
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks again when the answer is cut off or a gateway fails", async () => {
    const reach = fetch;
    const broken = [
      () => new Response('{"entries":[', { status: 200 }),
      () => new Response("Bad gateway", { status: 502 }),
    ];
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      const answer = await reach(address, init);
      const next = init?.method === "POST" ? broken.shift() : undefined;
      return next ? next() : answer;
    });
    const sent = await send(remote, 1, box("a"));
    expect(sent.kind).toBe("accepted");
    if (sent.kind === "accepted") expect(sent.entries).toHaveLength(2);
    expect(await fetchLog(remote)).toHaveLength(3);
  });
});
