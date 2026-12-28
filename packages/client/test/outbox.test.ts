// The outbox against the real server app in-process. Answers can be held back by a gate,
// so a test decides what others write while an action waits for its answer.

import { type Session, startSession } from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import type { Catalog, Command, LogEntry, Violation } from "@space-model/core";
import { createApp, createHub, memoryStore } from "@space-model/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOutbox,
  fetchLog,
  follow,
  type Outbox,
  type Remote,
  start,
} from "../src/index.js";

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
const me: Remote = { model: "m", actor: "me", application: "test" };

let app: ReturnType<typeof createApp>;
let opened: Promise<void> | undefined;
let holding: "request" | "answer" = "request";
let release: () => void = () => {};
/**
 * Holds back fetches until `open` is called: the requests themselves, so others can
 * write first, or with "answer" only the server's answers to requests it has taken.
 */
function shut(what: "request" | "answer" = "request") {
  holding = what;
  opened = new Promise((r) => {
    release = r;
  });
}
function open() {
  release();
  opened = undefined;
}

beforeEach(() => {
  app = createApp(createHub(memoryStore()));
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    if (holding === "request") await opened;
    const res = await app.request(address, init);
    if (holding === "answer") await opened;
    return res;
  });
});
afterEach(() => {
  open();
  vi.unstubAllGlobals();
});

/** Another client writing straight to the server, past the gate. */
async function others(label: string, commands: Command[]): Promise<LogEntry[]> {
  const log = (await (await app.request("/api/models/m")).json()) as {
    entries: LogEntry[];
  };
  const res = await app.request("/api/models/m/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      after: log.entries.length,
      actor: "other",
      application: "test",
      label,
      commands,
    }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { entries: LogEntry[] }).entries;
}

const box = (id: string, x: number): Command[] => [
  {
    type: "CreateEntity",
    id,
    instanceOf: "box@1",
    label: id,
    transform: { position: [x, 0, 0] },
  },
];

let counter = 0;
async function setUp(listener: Parameters<typeof createOutbox>[2] = {}) {
  counter = 0;
  await start(me, {
    label: "Set the scene",
    commands: [{ type: "InstallCatalog", catalog }],
  });
  const editor = follow("me", (await fetchLog(me)) ?? []);
  const session: Session = startSession(catalog, [], {
    actor: "me",
    editor,
    newId: () => `id-${++counter}`,
  });
  return createOutbox(me, session, listener);
}

const place = (x: number) => (s: Session) =>
  placeAt(s, "box@1", { position: [x, 0, 0] });
const entities = (o: Outbox) => [...o.view().editor.model.entities.keys()];
const labels = (entries: readonly LogEntry[]) => [
  ...new Set(entries.map((e) => e.label)),
];

describe("the outbox", () => {
  it("shows an action at once, then follows the server's log with it", async () => {
    const outbox = await setUp();
    shut();
    const shown = outbox.submit(place(0));
    expect(shown.ok).toBe(true);
    expect(entities(outbox)).toEqual(["id-1"]);
    expect(outbox.pending()).toEqual([{ label: "Add Box 1", kind: "action" }]);
    expect(outbox.followed().editor.model.entities.size).toBe(0);
    open();
    await outbox.idle();
    expect(outbox.pending()).toEqual([]);
    expect(entities(outbox)).toEqual(["id-1"]);
    expect(outbox.view()).toBe(outbox.followed());
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Add Box 1",
    ]);
  });

  it("queues a refusal from the core nowhere", async () => {
    const outbox = await setUp();
    outbox.submit(place(0));
    const refused = outbox.submit(place(0.5));
    expect(refused.ok).toBe(false);
    await outbox.idle();
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Add Box 1",
    ]);
  });

  it("sends actions one at a time, in order, without waiting to show them", async () => {
    const outbox = await setUp();
    shut();
    outbox.submit(place(0));
    outbox.submit(place(2));
    outbox.submit(place(4));
    expect(entities(outbox)).toEqual(["id-1", "id-2", "id-3"]);
    expect(outbox.pending()).toHaveLength(3);
    open();
    await outbox.idle();
    const log = (await fetchLog(me)) ?? [];
    expect(labels(log)).toEqual([
      "Set the scene",
      "Add Box 1",
      "Add Box 2",
      "Add Box 3",
    ]);
    expect(entities(outbox)).toEqual(["id-1", "id-2", "id-3"]);
  });

  it("works a stale action out again on what others wrote, keeping its ids", async () => {
    const outbox = await setUp();
    shut();
    outbox.submit(place(0));
    await others("Theirs", box("theirs", 3));
    open();
    await outbox.idle();
    expect(entities(outbox).sort()).toEqual(["id-1", "theirs"]);
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Theirs",
      "Add Box 1",
    ]);
  });

  it("drops an action others' writes refuse, and works the later ones out again", async () => {
    const dropped: [string, readonly Violation[]][] = [];
    const outbox = await setUp({ dropped: (l, v) => dropped.push([l, v]) });
    shut();
    outbox.submit(place(0));
    outbox.submit(place(3));
    // Someone puts a box where the first one goes, before ours reaches the server.
    await others("Theirs", box("theirs", 0.2));
    open();
    await outbox.idle();
    expect(dropped.map(([label]) => label)).toEqual(["Add Box 1"]);
    expect(dropped[0]?.[1][0]?.code).toBe("parts-overlap");
    expect(entities(outbox).sort()).toEqual(["id-2", "theirs"]);
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Theirs",
      "Add Box 1",
    ]);
  });

  it("shows what others send with the pending actions on top", async () => {
    const outbox = await setUp();
    shut();
    outbox.submit(place(0));
    const theirs = await others("Theirs", box("theirs", 3));
    // The event stream brings theirs while ours waits: it is held until our answer.
    outbox.receive(theirs);
    expect(entities(outbox)).toEqual(["id-1"]);
    open();
    await outbox.idle();
    expect(entities(outbox).sort()).toEqual(["id-1", "theirs"]);
    // And once nothing is waiting, events show at once.
    outbox.receive(await others("More", box("more", 6)));
    expect(entities(outbox).sort()).toEqual(["id-1", "more", "theirs"]);
  });

  it("never shows an action twice when the stream brings it before the answer", async () => {
    const outbox = await setUp();
    shut("answer");
    outbox.submit(place(0));
    // Let the server take it; the answer is held, but the stream has the entries.
    await vi.waitFor(async () => {
      const res = await app.request("/api/models/m");
      const { entries } = (await res.json()) as { entries: LogEntry[] };
      // One entry for each command of the action, all written at once.
      expect(labels(entries)).toContain("Add Box 1");
    });
    const res = await app.request("/api/models/m");
    const { entries } = (await res.json()) as { entries: LogEntry[] };
    outbox.receive(entries.slice(1));
    open();
    await outbox.idle();
    expect(labels(outbox.view().editor.log)).toEqual([
      "Set the scene",
      "Add Box 1",
    ]);
  });

  it("keeps an action the server took though its answer was lost", async () => {
    const dropped: string[] = [];
    const outbox = await setUp({ dropped: (label) => dropped.push(label) });
    const answered = fetch;
    let lost = false;
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      const res = await answered(address, init);
      if (lost) return res;
      lost = true;
      throw new TypeError("Failed to fetch");
    });
    outbox.submit(place(0));
    outbox.submit(place(2));
    await outbox.idle();
    vi.stubGlobal("fetch", answered);
    expect(lost).toBe(true);
    expect(dropped).toEqual([]);
    expect(entities(outbox)).toEqual(["id-1", "id-2"]);
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Add Box 1",
      "Add Box 2",
    ]);
  });

  it("queues undo behind pending actions and shows it once confirmed", async () => {
    const outbox = await setUp();
    shut();
    outbox.submit(place(0));
    outbox.travel("undo");
    expect(outbox.pending().map((p) => p.kind)).toEqual(["action", "undo"]);
    expect(entities(outbox)).toEqual(["id-1"]);
    open();
    await outbox.idle();
    expect(entities(outbox)).toEqual([]);
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Add Box 1",
      "Undo Add Box 1",
    ]);
  });
});

describe("undo and redo take back only what they were asked for", () => {
  const setUpTold = async () => {
    const dropped: string[] = [];
    const outbox = await setUp({
      dropped: (label, violations) =>
        dropped.push(`${label}: ${violations[0]?.code}`),
    });
    return { outbox, dropped };
  };
  const logged = async () => labels((await fetchLog(me)) ?? []);

  it("leaves others' work when the action to undo was refused", async () => {
    const { outbox, dropped } = await setUpTold();
    shut();
    outbox.submit(place(0));
    outbox.travel("undo");
    // Their box is where ours goes, so ours is refused and theirs is the newest action.
    await others("Theirs", box("theirs", 0.2));
    open();
    await outbox.idle();
    expect(entities(outbox)).toEqual(["theirs"]);
    expect(await logged()).toEqual(["Set the scene", "Theirs"]);
    expect(outbox.pending()).toEqual([]);
    // Ours is gone, which is what the undo was for: only the refusal is told.
    expect(dropped).toEqual(["Add Box 1: parts-overlap"]);
  });

  it("leaves others' work when a second undo was for an older action", async () => {
    const { outbox, dropped } = await setUpTold();
    outbox.submit(place(5));
    await outbox.idle();
    shut();
    outbox.submit(place(0));
    outbox.travel("undo");
    outbox.travel("undo");
    await others("Theirs", box("theirs", 0.2));
    open();
    await outbox.idle();
    expect(entities(outbox).sort()).toEqual(["id-1", "theirs"]);
    expect(await logged()).toEqual(["Set the scene", "Add Box 1", "Theirs"]);
    expect(dropped).toEqual(["Add Box 2: parts-overlap", "Undo: server"]);
  });

  it("leaves what others wrote after the action, before the undo was sent", async () => {
    const told: string[] = [];
    const outbox = await setUp({
      dropped: (label, violations) =>
        told.push(`${label}: ${violations[0]?.message}`),
    });
    shut("answer");
    outbox.submit(place(0));
    outbox.travel("undo");
    await vi.waitFor(async () => {
      const res = await app.request("/api/models/m");
      const { entries } = (await res.json()) as { entries: LogEntry[] };
      expect(labels(entries)).toContain("Add Box 1");
    });
    // The stream brings theirs before the answer to ours.
    outbox.receive(await others("Theirs", box("theirs", 3)));
    open();
    await outbox.idle();
    expect(entities(outbox).sort()).toEqual(["id-1", "theirs"]);
    expect(await logged()).toEqual(["Set the scene", "Add Box 1", "Theirs"]);
    expect(told).toEqual([
      "Undo: The model changed meanwhile; undo again to undo Theirs",
    ]);
    // Asked again, now that theirs is seen, it takes theirs back.
    outbox.travel("undo");
    await outbox.idle();
    expect(entities(outbox)).toEqual(["id-1"]);
  });

  it("still undoes an action worked out again on what others wrote", async () => {
    const { outbox, dropped } = await setUpTold();
    shut();
    outbox.submit(place(0));
    outbox.travel("undo");
    await others("Theirs", box("theirs", 3));
    open();
    await outbox.idle();
    expect(entities(outbox)).toEqual(["theirs"]);
    expect(await logged()).toEqual([
      "Set the scene",
      "Theirs",
      "Add Box 1",
      "Undo Add Box 1",
    ]);
    expect(dropped).toEqual([]);
  });

  it("takes several back and does them again, queued behind pending actions", async () => {
    const { outbox, dropped } = await setUpTold();
    shut();
    outbox.submit(place(0));
    outbox.submit(place(2));
    outbox.travel("undo");
    outbox.travel("undo");
    outbox.travel("redo");
    open();
    await outbox.idle();
    expect(entities(outbox)).toEqual(["id-1"]);
    expect((await logged()).slice(3)).toEqual([
      "Undo Add Box 2",
      "Undo Add Box 1",
      "Redo Add Box 1",
    ]);
    expect(dropped).toEqual([]);
  });

  it("says so when the server may have kept the action after all", async () => {
    const { outbox, dropped } = await setUpTold();
    const answered = fetch;
    // The server takes the action, but its answer never comes.
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      await answered(address, init);
      throw new TypeError("Failed to fetch");
    });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      outbox.submit(place(0));
      outbox.travel("undo");
      await vi.advanceTimersByTimeAsync(10_000);
      await outbox.idle();
    } finally {
      vi.useRealTimers();
    }
    vi.stubGlobal("fetch", answered);
    expect(await logged()).toEqual(["Set the scene", "Add Box 1"]);
    expect(dropped).toEqual(["Add Box 1: no-answer", "Undo: server"]);
    // The stream brings it, and undo asked again takes it back.
    outbox.receive(((await fetchLog(me)) ?? []).slice(1));
    expect(entities(outbox)).toEqual(["id-1"]);
    outbox.travel("undo");
    await outbox.idle();
    expect(entities(outbox)).toEqual([]);
  });

  it("drops a redo with the undo it was for", async () => {
    const { outbox, dropped } = await setUpTold();
    shut();
    outbox.submit(place(0));
    outbox.travel("undo");
    outbox.travel("redo");
    await others("Theirs", box("theirs", 0.2));
    open();
    await outbox.idle();
    expect(await logged()).toEqual(["Set the scene", "Theirs"]);
    expect(dropped).toEqual(["Add Box 1: parts-overlap"]);
  });
});

describe("closing the outbox", () => {
  it("drops what is pending, sends nothing more and refuses what comes after", async () => {
    const dropped: string[] = [];
    const outbox = await setUp({
      dropped: (label, violations) =>
        dropped.push(`${label}: ${violations[0]?.message ?? ""}`),
    });
    shut();
    outbox.submit(place(0));
    outbox.submit(place(2));
    expect(outbox.pending()).toHaveLength(2);
    outbox.close("The model was deleted");
    expect(outbox.pending()).toEqual([]);
    expect(entities(outbox)).toEqual([]);
    open();
    await outbox.idle();
    // The first was already on its way; the second was never sent.
    expect(labels((await fetchLog(me)) ?? [])).toEqual([
      "Set the scene",
      "Add Box 1",
    ]);
    expect(outbox.pending()).toEqual([]);

    const refused = outbox.submit(place(4));
    expect(refused).toMatchObject({
      ok: false,
      violations: [{ message: "The model was deleted" }],
    });
    outbox.travel("undo");
    expect(dropped).toEqual(["Undo: The model was deleted"]);
    expect(outbox.pending()).toEqual([]);
  });
});

describe("listening to the outbox", () => {
  it("tells every listener, and stops telling one that unsubscribes", async () => {
    const outbox = await setUp();
    const told: string[] = [];
    const stop = outbox.subscribe({ changed: () => told.push("changed") });
    outbox.subscribe({ closed: (why) => told.push(why) });
    outbox.submit(place(0));
    stop();
    outbox.submit(place(2));
    outbox.close("Gone");
    expect(told).toEqual(["changed", "Gone"]);
    await outbox.idle();
  });
});
