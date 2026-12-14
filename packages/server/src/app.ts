// The HTTP API for shared models. Clients read a model's log, send actions built on it,
// and listen for what others send. It knows no catalogs or domains: the first action of
// a model installs its catalog like any command.

import { serveStatic } from "@hono/node-server/serve-static";
import { type Command, ParseError, parseCommand } from "@space-model/core";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Hub, Submission } from "./hub.js";

/** Lower-case letters, digits and dashes, so a name is also a safe file name. */
const MODEL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** How often an idle event stream sends a comment, so proxies keep it open. */
const KEEP_ALIVE_MS = 20_000;

class BadRequest extends Error {}

function readSubmission(body: unknown): Submission {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    throw new BadRequest("expected a JSON object");
  const rec = body as Record<string, unknown>;
  const { after, actor, application } = rec;
  if (typeof after !== "number" || !Number.isInteger(after) || after < 0)
    throw new BadRequest("after: expected the number of log entries seen");
  if (typeof actor !== "string" || actor === "" || actor.length > 64)
    throw new BadRequest("actor: expected a name of 1 to 64 characters");
  if (
    typeof application !== "string" ||
    application === "" ||
    application.length > 64
  )
    throw new BadRequest(
      "application: expected the name of the sending application, 1 to 64 characters; a client built before 12 Dec 2026 sends none: reload the page or update the CLI",
    );
  if ("history" in rec) {
    if (rec.history !== "undo" && rec.history !== "redo")
      throw new BadRequest('history: expected "undo" or "redo"');
    return { after, actor, application, history: rec.history };
  }
  const { label, commands } = rec;
  if (typeof label !== "string" || label === "")
    throw new BadRequest("label: expected what the action is called");
  if (!Array.isArray(commands) || commands.length === 0)
    throw new BadRequest("commands: expected a list of commands");
  let parsed: Command[];
  try {
    parsed = commands.map((c, i) => parseCommand(c, `commands[${i}]`));
  } catch (error) {
    if (error instanceof ParseError) throw new BadRequest(error.message);
    throw error;
  }
  return { after, actor, application, label, commands: parsed };
}

/** What the server serves besides the API. */
export interface AppOptions {
  /**
   * A folder of static files, such as the built web view (`packages/web/dist`), served
   * at the root so one server gives both the page and the API it talks to.
   */
  site?: string;
  /**
   * The published catalog files the products SDK reads, by path, served under
   * /products/. They never change once published, so they may be cached for good, as a
   * CDN would; only the index is read afresh. The server does not look inside them.
   */
  products?: ReadonlyMap<string, string | Uint8Array>;
}

export function createApp(hub: Hub, options: AppOptions = {}): Hono {
  const app = new Hono();

  app.use("/api/models/:name/*", async (c, next) => {
    if (!MODEL_NAME.test(c.req.param("name") ?? ""))
      return c.json({ error: "model names are a-z, 0-9 and -" }, 400);
    await next();
  });
  app.use("/api/models/:name", async (c, next) => {
    if (!MODEL_NAME.test(c.req.param("name")))
      return c.json({ error: "model names are a-z, 0-9 and -" }, 400);
    await next();
  });

  /** Every model on the server: its name, number of actions and last change. */
  app.get("/api/models", async (c) => c.json({ models: await hub.list() }));

  /**
   * Deletes the model: its log is put aside, not destroyed, and viewers are told. 204,
   * or 404 when there is no such model.
   */
  app.delete("/api/models/:name", async (c) => {
    if (!(await hub.remove(c.req.param("name"))))
      return c.json({ error: "no such model" }, 404);
    return c.body(null, 204);
  });

  /** The whole log of a model, which a client follows to get the model. */
  app.get("/api/models/:name", async (c) => {
    const log = await hub.log(c.req.param("name"));
    if (log === undefined) return c.json({ error: "no such model" }, 404);
    return c.json({ entries: log });
  });

  /**
   * An action, or undo or redo, built on the first `after` entries. 200 with the new
   * entries; 409 with the entries the client missed; 422 with the core's violations;
   * 404 when the model does not exist and `after` is not 0.
   */
  app.post("/api/models/:name/actions", async (c) => {
    let submission: Submission;
    try {
      submission = readSubmission(await c.req.json());
    } catch (error) {
      if (error instanceof BadRequest || error instanceof SyntaxError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
    const outcome = await hub.submit(c.req.param("name"), submission);
    switch (outcome.kind) {
      case "accepted":
        return c.json({ entries: outcome.entries });
      case "stale":
        return c.json({ entries: outcome.entries }, 409);
      case "rejected":
        return c.json({ violations: outcome.violations }, 422);
      case "missing":
        return c.json({ error: "no such model" }, 404);
    }
  });

  /**
   * Server-sent events: an `entries` event for every accepted write, starting with the
   * entries after `after`, so a client that has seen that many misses nothing; and a
   * `deleted` event, which ends the stream, when the model is deleted.
   */
  app.get("/api/models/:name/events", (c) => {
    const name = c.req.param("name");
    const after = Number(c.req.query("after") ?? "0");
    return streamSSE(c, async (stream) => {
      let sent = Number.isInteger(after) && after >= 0 ? after : 0;
      const send = (entries: readonly { seq: number }[]) => {
        const fresh = entries.filter((e) => e.seq > sent);
        const last = fresh.at(-1);
        if (!last) return;
        sent = last.seq;
        void stream.writeSSE({
          event: "entries",
          id: String(last.seq),
          data: JSON.stringify(fresh),
        });
      };
      // Ends when the viewer goes, or with a `deleted` event when the model is deleted.
      let end = () => {};
      const ended = new Promise<void>((resolve) => {
        end = resolve;
      });
      stream.onAbort(end);
      // Listen first, then send what came before, so nothing falls between the two.
      const stop = hub.listen(name, send, () => {
        void stream
          .writeSSE({ event: "deleted", data: JSON.stringify({ model: name }) })
          .finally(end);
      });
      send((await hub.log(name)) ?? []);
      const keepAlive = setInterval(() => {
        void stream.write(": keep-alive\n\n");
      }, KEEP_ALIVE_MS);
      await ended;
      clearInterval(keepAlive);
      stop();
    });
  });

  const products = options.products;
  if (products !== undefined) {
    app.get("/products/*", (c) => {
      const path = c.req.path.slice("/products/".length);
      const file = products.get(path);
      if (file === undefined) return c.json({ error: "not found" }, 404);
      const type = path.endsWith(".json")
        ? "application/json"
        : path.endsWith(".glb")
          ? "model/gltf-binary"
          : "application/octet-stream";
      return c.body(file as Uint8Array<ArrayBuffer> | string, 200, {
        "content-type": type,
        "cache-control":
          path === "index.json"
            ? "no-cache"
            : "public, max-age=31536000, immutable",
      });
    });
  }

  if (options.site !== undefined) {
    // Anything not under /api is a file of the site; /api never falls through to it.
    app.all("/api/*", (c) => c.json({ error: "not found" }, 404));
    app.use("*", serveStatic({ root: options.site }));
  }

  return app;
}
