import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Catalog,
  type Command,
  createEditor,
  type LogEntry,
} from "@space-model/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createApp,
  createHub,
  fileStore,
  type LogStore,
  memoryStore,
} from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [{ id: "box@1", label: "Box", envelope: { size: [1, 1, 1] } }],
};

const scene = {
  label: "Set the scene",
  commands: [{ type: "InstallCatalog", catalog }] as Command[],
};

const box = (id: string, x = 0): Command => ({
  type: "CreateEntity",
  id,
  instanceOf: "box@1",
  transform: { position: [x, 0, 0] },
});

function server() {
  return createApp(createHub(memoryStore()));
}

type App = ReturnType<typeof server>;

async function post(app: App, body: unknown, model = "demo") {
  const res = await app.request(`/api/models/${model}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

async function started(): Promise<App> {
  const app = server();
  const res = await post(app, {
    after: 0,
    application: "web",
    actor: "web-a",
    ...scene,
  });
  expect(res.status).toBe(200);
  return app;
}

async function log(app: App, model = "demo"): Promise<LogEntry[]> {
  const res = await app.request(`/api/models/${model}`);
  return ((await res.json()) as { entries: LogEntry[] }).entries;
}

describe("shared models over HTTP", () => {
  it("starts a model with its first action, and serves the log to follow", async () => {
    const app = await started();
    const res = await post(app, {
      after: 1,
      application: "web",
      actor: "web-b",
      label: "Add a box",
      commands: [box("a")],
    });
    expect(res.status).toBe(200);
    expect(res.body.entries).toMatchObject([
      {
        seq: 2,
        action: 2,
        application: "web",
        actor: "web-b",
        label: "Add a box",
      },
    ]);

    // A client following the log gets the server's model and log exactly.
    const client = createEditor({ actor: "web-c" });
    expect(client.follow(await log(app)).ok).toBe(true);
    expect(client.model.entities.has("a")).toBe(true);
    expect(client.log.map((e) => e.actor)).toEqual(["web-a", "web-b"]);
  });

  it("refuses a write built on an older log, and returns what the client missed", async () => {
    const app = await started();
    await post(app, {
      after: 1,
      application: "web",
      actor: "web-a",
      label: "Add a",
      commands: [box("a")],
    });
    const res = await post(app, {
      after: 1,
      application: "web",
      actor: "web-b",
      label: "Add b",
      commands: [box("b", 3)],
    });
    expect(res.status).toBe(409);
    expect(res.body.entries).toMatchObject([{ seq: 2, label: "Add a" }]);
    expect(await log(app)).toHaveLength(2);
  });

  it("lets one of two writes on the same log through when they arrive together", async () => {
    const app = await started();
    const [a, b] = await Promise.all([
      post(app, {
        after: 1,
        application: "web",
        actor: "web-a",
        label: "Add a",
        commands: [box("a")],
      }),
      post(app, {
        after: 1,
        application: "web",
        actor: "web-b",
        label: "Add b",
        commands: [box("b", 3)],
      }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await log(app)).toHaveLength(2);
  });

  it("returns the core's violations and writes nothing when an action is rejected", async () => {
    const app = await started();
    const res = await post(app, {
      after: 1,
      application: "web",
      actor: "web-a",
      label: "Add a twice",
      commands: [box("a"), box("a")],
    });
    expect(res.status).toBe(422);
    expect(res.body.violations).toMatchObject([{ code: "entity-exists" }]);
    expect(await log(app)).toHaveLength(1);
  });

  it("undoes and redoes the last action on the model, whoever did it", async () => {
    const app = await started();
    await post(app, {
      after: 1,
      application: "web",
      actor: "web-a",
      label: "Add a",
      commands: [box("a")],
    });
    const undone = await post(app, {
      after: 2,
      application: "web",
      actor: "web-b",
      history: "undo",
    });
    expect(undone.status).toBe(200);
    expect(undone.body.entries).toMatchObject([
      {
        application: "web",
        actor: "web-b",
        label: "Undo Add a",
        command: { type: "Undo" },
      },
    ]);
    const redone = await post(app, {
      after: 3,
      application: "web",
      actor: "web-a",
      history: "redo",
    });
    expect(redone.body.entries).toMatchObject([{ label: "Redo Add a" }]);
    const nothing = await post(app, {
      after: 4,
      application: "web",
      actor: "web-a",
      history: "redo",
    });
    expect(nothing.status).toBe(422);
    expect(nothing.body.violations).toMatchObject([
      { code: "nothing-to-redo" },
    ]);
  });

  it("answers 404 for a model that does not exist, unless a write starts it", async () => {
    const app = server();
    expect((await app.request("/api/models/none")).status).toBe(404);
    const res = await post(
      app,
      { after: 3, application: "web", actor: "web-a", ...scene },
      "none",
    );
    expect(res.status).toBe(404);
  });

  it("answers 400 for a bad name, a bad body or a command that does not parse", async () => {
    const app = await started();
    expect((await app.request("/api/models/Bad_Name")).status).toBe(400);
    const cases: unknown[] = [
      [],
      {
        after: -1,
        application: "web",
        actor: "a",
        label: "x",
        commands: [box("a")],
      },
      {
        after: 1,
        application: "web",
        actor: "",
        label: "x",
        commands: [box("a")],
      },
      {
        after: 1,
        application: "web",
        actor: "a",
        label: "",
        commands: [box("a")],
      },
      { after: 1, application: "web", actor: "a", label: "x", commands: [] },
      {
        after: 1,
        application: "web",
        actor: "a",
        label: "x",
        commands: [{ type: "Explode" }],
      },
      { after: 1, application: "web", actor: "a", history: "sideways" },
      { after: 1, actor: "a", label: "x", commands: [box("a")] },
      { after: 1, application: "", actor: "a", history: "undo" },
      { after: 1, application: "x".repeat(65), actor: "a", history: "undo" },
    ];
    for (const body of cases) {
      expect((await post(app, body)).status).toBe(400);
    }
    expect(await log(app)).toHaveLength(1);
  });
});

describe("stamping accepted actions", () => {
  it("stamps every entry of an action with the server's time and the application", async () => {
    let clock = new Date("2026-12-12T09:30:15.250Z");
    const app = createApp(createHub(memoryStore(), { now: () => clock }));
    await post(app, { after: 0, application: "cli", actor: "cli", ...scene });
    clock = new Date("2026-12-12T09:31:00.000Z");
    const res = await post(app, {
      after: 1,
      application: "web",
      actor: "web-b",
      label: "Add two boxes",
      commands: [box("a"), box("b", 2)],
    });
    expect(res.body.entries).toMatchObject([
      { seq: 2, at: "2026-12-12T09:31:00.000Z", application: "web" },
      { seq: 3, at: "2026-12-12T09:31:00.000Z", application: "web" },
    ]);
    clock = new Date("2026-12-12T09:32:00.000Z");
    await post(app, {
      after: 3,
      application: "cli",
      actor: "cli",
      history: "undo",
    });
    expect(
      (await log(app)).map((e) => [e.seq, e.at, e.application, e.actor]),
    ).toEqual([
      [1, "2026-12-12T09:30:15.250Z", "cli", "cli"],
      [2, "2026-12-12T09:31:00.000Z", "web", "web-b"],
      [3, "2026-12-12T09:31:00.000Z", "web", "web-b"],
      [4, "2026-12-12T09:32:00.000Z", "cli", "cli"],
    ]);
  });

  it("does not stamp a write it refuses", async () => {
    let calls = 0;
    const app = createApp(
      createHub(memoryStore(), {
        now: () => {
          calls++;
          return new Date("2026-12-12T09:30:00Z");
        },
      }),
    );
    await post(app, { after: 0, application: "web", actor: "web-a", ...scene });
    await post(app, { after: 0, application: "web", actor: "web-b", ...scene });
    await post(app, {
      after: 1,
      application: "web",
      actor: "web-a",
      label: "Add a box",
      commands: [{ ...box("a"), instanceOf: "nothing@1" }],
    });
    expect(calls).toBe(1);
  });
});

describe("loading and storing", () => {
  const add = (after: number, id: string) => ({
    after,
    application: "web",
    actor: "web-a",
    label: `Add ${id}`,
    commands: [box(id)],
  });

  /** A store whose first read takes its snapshot at once but answers only when let go. */
  async function slowFirstRead() {
    const inner = memoryStore();
    const editor = createEditor({ actor: "web-a" });
    editor.dispatchAction({ ...scene, actor: "web-a" });
    await inner.append("demo", editor.log);
    let letGo = () => {};
    const gate = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    let reads = 0;
    const store: LogStore = {
      ...inner,
      async read(model) {
        const snapshot = await inner.read(model);
        if (reads++ === 0) await gate;
        return snapshot;
      },
      append: inner.append,
    };
    return { store, letGo };
  }

  it("loads a model once when a read and a write ask for it together", async () => {
    const { store, letGo } = await slowFirstRead();
    const hub = createHub(store);
    const reading = hub.log("demo");
    const writing = hub.submit("demo", add(1, "a"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    letGo();
    await reading;
    expect((await writing).kind).toBe("accepted");
    // The write was built on the whole log, and the next one follows it.
    expect((await hub.submit("demo", add(2, "b"))).kind).toBe("accepted");
    expect((await hub.log("demo"))?.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("leaves the model as it was when storing fails", async () => {
    const inner = memoryStore();
    let failing = false;
    const store: LogStore = {
      ...inner,
      async append(model, entries) {
        if (failing) throw new Error("disk full");
        await inner.append(model, entries);
      },
    };
    const hub = createHub(store);
    await hub.submit("demo", {
      ...scene,
      after: 0,
      application: "web",
      actor: "web-a",
    });
    failing = true;
    await expect(hub.submit("demo", add(1, "a"))).rejects.toThrow("disk full");
    failing = false;
    expect(await hub.log("demo")).toHaveLength(1);
    expect((await hub.submit("demo", add(1, "a"))).kind).toBe("accepted");
    expect((await inner.read("demo"))?.map((e) => e.seq)).toEqual([1, 2]);
  });

  it("tells a client that sends no application to reload or update", async () => {
    const app = await started();
    const res = await post(app, {
      after: 1,
      actor: "web-a",
      label: "x",
      commands: [box("a")],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/reload the page or update the CLI/);
  });
});

describe("listening for changes", () => {
  it("streams the entries after the client's position, then every accepted write", async () => {
    const app = await started();
    const res = await app.request("/api/models/demo/events?after=0");
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body?.getReader();
    if (!reader) throw new Error("no stream");
    const decoder = new TextDecoder();
    const next = async () => decoder.decode((await reader.read()).value);

    expect(await next()).toContain('"label":"Set the scene"');
    await post(app, {
      after: 1,
      application: "web",
      actor: "web-b",
      label: "Add a",
      commands: [box("a")],
    });
    const event = await next();
    expect(event).toContain("event: entries");
    expect(event).toContain("id: 2");
    expect(event).toContain('"label":"Add a"');
    await reader.cancel();
  });
});

describe("listing and deleting models", () => {
  async function remove(app: App, model = "demo") {
    return app.request(`/api/models/${model}`, { method: "DELETE" });
  }

  it("lists every model by name, with its number of actions and last change", async () => {
    let clock = 0;
    const times = [
      "2026-12-14T10:00:00.000Z",
      "2026-12-14T10:30:00.000Z",
      "2026-12-14T11:00:00.000Z",
    ];
    const app = createApp(
      createHub(memoryStore(), { now: () => new Date(times[clock++] ?? "") }),
    );
    expect(await (await app.request("/api/models")).json()).toEqual({
      models: [],
    });
    await post(
      app,
      { after: 0, application: "web", actor: "a", ...scene },
      "zeta",
    );
    await post(
      app,
      { after: 0, application: "cli", actor: "b", ...scene },
      "alpha",
    );
    await post(
      app,
      {
        after: 1,
        application: "cli",
        actor: "b",
        label: "Add two",
        commands: [box("a"), box("b", 2)],
      },
      "alpha",
    );
    const res = await app.request("/api/models");
    expect(res.status).toBe(200);
    // Actions, not entries: "Add two" is one action of two commands.
    expect(await res.json()).toEqual({
      models: [
        { name: "alpha", actions: 2, changed: "2026-12-14T11:00:00.000Z" },
        { name: "zeta", actions: 1, changed: "2026-12-14T10:00:00.000Z" },
      ],
    });
  });

  it("deletes a model, frees its name, and answers 404 for one that is not there", async () => {
    const app = await started();
    expect((await remove(app)).status).toBe(204);
    expect((await app.request("/api/models/demo")).status).toBe(404);
    expect(await (await app.request("/api/models")).json()).toEqual({
      models: [],
    });
    expect((await remove(app)).status).toBe(404);
    expect((await remove(app, "Bad_Name")).status).toBe(400);
    // A write built on the deleted log finds no model; a new start takes the name.
    const late = await post(app, {
      after: 1,
      application: "web",
      actor: "web-b",
      label: "Add a",
      commands: [box("a")],
    });
    expect(late.status).toBe(404);
    const again = await post(app, {
      after: 0,
      application: "web",
      actor: "web-b",
      ...scene,
    });
    expect(again.status).toBe(200);
    expect((await log(app)).map((e) => e.actor)).toEqual(["web-b"]);
  });

  it("deletes only after the writes already queued for the model", async () => {
    const hub = createHub(memoryStore());
    await hub.submit("demo", {
      ...scene,
      after: 0,
      actor: "a",
      application: "web",
    });
    const writing = hub.submit("demo", {
      after: 1,
      actor: "a",
      application: "web",
      label: "Add a",
      commands: [box("a")],
    });
    const removing = hub.remove("demo");
    expect((await writing).kind).toBe("accepted");
    expect(await removing).toBe(true);
    expect(await hub.log("demo")).toBeUndefined();
  });

  it("tells open event streams the model was deleted, and ends them", async () => {
    const app = await started();
    const res = await app.request("/api/models/demo/events?after=0");
    const reader = res.body?.getReader();
    if (!reader) throw new Error("no stream");
    const decoder = new TextDecoder();
    expect(decoder.decode((await reader.read()).value)).toContain(
      "event: entries",
    );
    await remove(app);
    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value);
    }
    expect(rest).toContain("event: deleted");
    expect(rest).toContain('"model":"demo"');
  });
});

describe("storing logs in files", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("keeps a model's log across restarts", async () => {
    dir = await mkdtemp(join(tmpdir(), "sm-server-"));
    const first = createApp(createHub(fileStore(dir)));
    await post(first, {
      after: 0,
      application: "web",
      actor: "web-a",
      ...scene,
    });
    await post(first, {
      after: 1,
      application: "web",
      actor: "web-a",
      label: "Add a",
      commands: [box("a")],
    });

    const second = createApp(createHub(fileStore(dir)));
    const entries = await log(second);
    expect(entries.map((e) => e.label)).toEqual(["Set the scene", "Add a"]);
    expect(entries.map((e) => e.application)).toEqual(["web", "web"]);
    expect(entries.every((e) => typeof e.at === "string")).toBe(true);
    // And it carries on from there.
    const res = await post(second, {
      after: 2,
      application: "web",
      actor: "web-b",
      history: "undo",
    });
    expect(res.status).toBe(200);
  });

  it("lists the models stored, and moves a deleted one aside rather than destroying it", async () => {
    dir = await mkdtemp(join(tmpdir(), "sm-server-"));
    const app = createApp(
      createHub(fileStore(dir), {
        now: () => new Date("2026-12-14T15:30:00.000Z"),
      }),
    );
    expect(await (await app.request("/api/models")).json()).toEqual({
      models: [],
    });
    await post(app, { after: 0, application: "web", actor: "a", ...scene });
    await post(
      app,
      { after: 0, application: "web", actor: "a", ...scene },
      "other",
    );
    expect(
      (
        (await (await app.request("/api/models")).json()) as {
          models: { name: string }[];
        }
      ).models.map((m) => m.name),
    ).toEqual(["demo", "other"]);

    expect(
      (await app.request("/api/models/demo", { method: "DELETE" })).status,
    ).toBe(204);
    expect(await readdir(join(dir, "deleted"))).toEqual([
      "demo-20261214T153000Z.jsonl",
    ]);
    // A server started afresh no longer has it.
    const second = createApp(createHub(fileStore(dir)));
    expect((await second.request("/api/models/demo")).status).toBe(404);
    expect(
      (
        (await (await second.request("/api/models")).json()) as {
          models: { name: string }[];
        }
      ).models.map((m) => m.name),
    ).toEqual(["other"]);
  });

  it("loads a log stored before entries were stamped, and stamps what follows", async () => {
    dir = await mkdtemp(join(tmpdir(), "sm-server-"));
    const editor = createEditor({ actor: "web-a" });
    editor.dispatchAction({ ...scene, actor: "web-a" });
    await writeFile(
      join(dir, "demo.jsonl"),
      editor.log.map((e) => `${JSON.stringify(e)}\n`).join(""),
    );
    const app = createApp(
      createHub(fileStore(dir), {
        now: () => new Date("2026-12-12T10:00:00Z"),
      }),
    );
    await post(app, {
      after: 1,
      application: "cli",
      actor: "cli",
      label: "Add a",
      commands: [box("a")],
    });
    expect((await log(app)).map((e) => [e.at, e.application])).toEqual([
      [undefined, undefined],
      ["2026-12-12T10:00:00.000Z", "cli"],
    ]);
  });
});

describe("serving the web view", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function site(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), "sm-site-"));
    await writeFile(
      join(dir, "index.html"),
      "<!doctype html><title>page</title>",
    );
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "assets", "app.js"), "console.log(1)");
    return dir;
  }

  it("serves the page and its files beside the API", async () => {
    const app = createApp(createHub(memoryStore()), { site: await site() });
    const page = await app.request("/?model=demo");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("<title>page</title>");
    const script = await app.request("/assets/app.js");
    expect(script.headers.get("content-type")).toContain("javascript");

    await app.request("/api/models/demo/actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        after: 0,
        application: "web",
        actor: "web-a",
        ...scene,
      }),
    });
    expect((await app.request("/api/models/demo")).status).toBe(200);
  });

  it("answers an unknown API path with a JSON 404, never a file", async () => {
    const app = createApp(createHub(memoryStore()), { site: await site() });
    const res = await app.request("/api/nothing");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
    expect((await app.request("/missing.js")).status).toBe(404);
  });

  it("serves no files when it is given no site", async () => {
    const app = createApp(createHub(memoryStore()));
    expect((await app.request("/")).status).toBe(404);
  });
});

describe("the published catalog files", () => {
  const products = new Map<string, string | Uint8Array>([
    ["index.json", '{"catalogs":[{"name":"c","file":"catalogs/c.abc.json"}]}'],
    ["catalogs/c.abc.json", '{"catalog":{},"assets":[]}'],
    ["assets/0123456789abcdef.glb", new Uint8Array([1, 2, 3])],
  ]);
  const app = createApp(createHub(memoryStore()), { products });

  it("serves them under /products/, caching all but the index for good", async () => {
    const index = await app.request("/products/index.json");
    expect(index.status).toBe(200);
    expect(index.headers.get("cache-control")).toBe("no-cache");
    expect(await index.json()).toEqual({
      catalogs: [{ name: "c", file: "catalogs/c.abc.json" }],
    });
    const asset = await app.request("/products/assets/0123456789abcdef.glb");
    expect(asset.headers.get("content-type")).toBe("model/gltf-binary");
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("answers 404 for a file that was never published", async () => {
    expect((await app.request("/products/catalogs/nope.json")).status).toBe(
      404,
    );
  });
});
