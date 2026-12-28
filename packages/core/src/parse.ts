import type {
  BehaviourSpec,
  Catalog,
  CatalogCheck,
  CatalogExchangeGroup,
  CatalogRowType,
  CatalogTemplate,
  CatalogType,
  Command,
  ConnectorDef,
  ConnectorKind,
  ConnectorRef,
  Json,
  PartRow,
  SlotOn,
  Transform,
  Vec3,
} from "./api.js";

/** Thrown when JSON data is not a valid catalog or command. The message names the path. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}

type Rec = Record<string, unknown>;

function fail(path: string, expected: string): never {
  throw new ParseError(`${path}: expected ${expected}`);
}

function record(
  value: unknown,
  path: string,
  allowed?: readonly string[],
): Rec {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(path, "an object");
  const rec = value as Rec;
  if (allowed) {
    for (const key of Object.keys(rec)) {
      if (!allowed.includes(key))
        throw new ParseError(`${path}: unknown field ${key}`);
    }
  }
  return rec;
}

function string(value: unknown, path: string): string {
  return typeof value === "string" && value !== ""
    ? value
    : fail(path, "a non-empty string");
}

function number(value: unknown, path: string): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fail(path, "a number");
}

function positive(value: unknown, path: string): number {
  const n = number(value, path);
  return n > 0 ? n : fail(path, "a number above 0");
}

function whole(value: unknown, path: string): number {
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : fail(path, "an integer");
}

function array(value: unknown, path: string): unknown[] {
  return Array.isArray(value) ? value : fail(path, "a list");
}

function vec3(value: unknown, path: string, item = number): Vec3 {
  const list = array(value, path);
  if (list.length !== 3) fail(path, "three numbers");
  return [
    item(list[0], `${path}[0]`),
    item(list[1], `${path}[1]`),
    item(list[2], `${path}[2]`),
  ];
}

/** `{ key: value }` if the value is present, else nothing: for optional fields. */
function maybe<K extends string, V>(
  key: K,
  value: V | undefined,
): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

function optional<T>(
  rec: Rec,
  key: string,
  path: string,
  read: (v: unknown, p: string) => T,
) {
  return rec[key] === undefined ? undefined : read(rec[key], `${path}.${key}`);
}

function transform(value: unknown, path: string): Transform {
  const rec = record(value, path, ["position", "yaw"]);
  return {
    position: vec3(rec.position, `${path}.position`),
    ...maybe("yaw", optional(rec, "yaw", path, number)),
  };
}

/** Plain JSON: what a domain component's value may be before its module reads it. */
function json(value: unknown, path: string): Json {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "number") return number(value, path);
  if (Array.isArray(value))
    return value.map((v, i) => json(v, `${path}[${i}]`));
  const rec = record(value, path);
  return Object.fromEntries(
    Object.entries(rec).map(([key, v]) => [key, json(v, `${path}.${key}`)]),
  );
}

/** Domain components by namespaced name, such as `architecture/plane`. */
function domainComponents(value: unknown, path: string): Record<string, Json> {
  const rec = record(value, path);
  return Object.fromEntries(
    Object.entries(rec).map(([key, v]) => [
      componentName(key, `${path}.${key}`),
      json(v, `${path}.${key}`),
    ]),
  );
}

function componentName(value: unknown, path: string): string {
  const name = string(value, path);
  return /^[^/]+\/[^/]+$/.test(name)
    ? name
    : fail(path, "a namespaced component name such as architecture/plane");
}

function behaviourSpec(value: unknown, path: string): BehaviourSpec {
  const rec = record(value, path);
  return { ...rec, type: string(rec.type, `${path}.type`) };
}

function connectorRef(value: unknown, path: string): ConnectorRef {
  const rec = record(value, path, ["entity", "connector", "at"]);
  return {
    entity: string(rec.entity, `${path}.entity`),
    connector: string(rec.connector, `${path}.connector`),
    ...maybe(
      "at",
      optional(rec, "at", path, (v, p): [number, number] => {
        const list = array(v, p);
        if (list.length !== 2) fail(p, "[column, row]");
        return [whole(list[0], `${p}[0]`), whole(list[1], `${p}[1]`)];
      }),
    ),
  };
}

function connectorDef(value: unknown, path: string): ConnectorDef {
  const rec = record(value, path, [
    "name",
    "kind",
    "frame",
    "required",
    "instead",
    "holds",
    "snap",
    "grid",
    "line",
    "surface",
  ]);
  const span = (x: unknown, q: string) => {
    const list = array(x, q);
    if (list.length !== 2) fail(q, "two numbers");
    const from = number(list[0], `${q}[0]`);
    const to = number(list[1], `${q}[1]`);
    if (!(to > from))
      fail(`${q}[1]`, `a number above ${q.split(".").at(-1)}[0]`);
    return [from, to] as const;
  };
  const notZero = (x: unknown, q: string) => {
    const v = vec3(x, q);
    if (v.every((c) => c === 0)) fail(q, "a direction that is not zero");
    return v;
  };
  return {
    name: string(rec.name, `${path}.name`),
    kind: string(rec.kind, `${path}.kind`),
    frame: transform(rec.frame, `${path}.frame`),
    ...maybe(
      "required",
      optional(rec, "required", path, (v, p) =>
        typeof v === "boolean"
          ? v
          : v === "when-available"
            ? ("when-available" as const)
            : fail(p, 'true, false or "when-available"'),
      ),
    ),
    ...maybe(
      "instead",
      optional(rec, "instead", path, (v, p) => string(v, p)),
    ),
    ...maybe(
      "holds",
      optional(rec, "holds", path, (v, p) => {
        const n = number(v, p);
        return Number.isInteger(n) && n >= 1
          ? n
          : fail(p, "a whole number from 1");
      }),
    ),
    ...maybe(
      "snap",
      optional(rec, "snap", path, (v, p) =>
        typeof v === "boolean" ? v : fail(p, "true or false"),
      ),
    ),
    ...maybe(
      "grid",
      optional(rec, "grid", path, (v, p) => {
        const grid = record(v, p, ["pitch", "columns", "rows"]);
        const count = (x: unknown, q: string) => {
          const n = whole(x, q);
          return n > 0 ? n : fail(q, "an integer above 0");
        };
        return {
          pitch: positive(grid.pitch, `${p}.pitch`),
          columns: count(grid.columns, `${p}.columns`),
          rows: count(grid.rows, `${p}.rows`),
        };
      }),
    ),
    ...maybe(
      "line",
      optional(rec, "line", path, (v, p) => {
        const line = record(v, p, ["direction", "length", "ends", "usual"]);
        const direction = vec3(line.direction, `${p}.direction`);
        if (direction.every((c) => c === 0)) {
          fail(`${p}.direction`, "a direction that is not zero");
        }
        if (line.length !== undefined && line.ends !== undefined) {
          fail(p, "a length or ends, not both");
        }
        return {
          direction,
          ...maybe(
            "length",
            optional(line, "length", p, (x, q) => positive(x, q)),
          ),
          ...maybe(
            "ends",
            optional(line, "ends", p, (x, q) => span(x, q)),
          ),
          ...maybe(
            "usual",
            optional(line, "usual", p, (x, q) => number(x, q)),
          ),
        };
      }),
    ),
    ...maybe(
      "surface",
      optional(rec, "surface", path, (v, p) => {
        const surface = record(v, p, ["direction", "up", "ends", "upEnds"]);
        return {
          direction: notZero(surface.direction, `${p}.direction`),
          up: notZero(surface.up, `${p}.up`),
          ...maybe(
            "ends",
            optional(surface, "ends", p, (x, q) => span(x, q)),
          ),
          ...maybe(
            "upEnds",
            optional(surface, "upEnds", p, (x, q) => span(x, q)),
          ),
        };
      }),
    ),
  };
}

function partRow(value: unknown, path: string): PartRow {
  const row = record(value, path, [
    "type",
    "back",
    "left",
    "right",
    "up",
    "bottom",
  ]);
  return {
    type: versionedId(row.type, `${path}.type`),
    back: string(row.back, `${path}.back`),
    left: string(row.left, `${path}.left`),
    right: string(row.right, `${path}.right`),
    ...maybe(
      "up",
      optional(row, "up", path, (x, q) => number(x, q)),
    ),
    ...maybe("bottom", optional(row, "bottom", path, string)),
  };
}

function catalogType(value: unknown, path: string): CatalogType {
  const rec = record(value, path, [
    "id",
    "label",
    "categories",
    "connectors",
    "envelope",
    "flat",
    "behaviours",
    "run",
    "row",
    "otherRows",
  ]);
  return {
    id: versionedId(rec.id, `${path}.id`),
    ...maybe("row", optional(rec, "row", path, partRow)),
    ...maybe(
      "otherRows",
      optional(rec, "otherRows", path, (v, p) =>
        array(v, p).map((r, i) => partRow(r, `${p}[${i}]`)),
      ),
    ),
    ...maybe(
      "run",
      optional(rec, "run", path, (v, p) => {
        const run = record(v, p, ["back", "left", "right", "up"]);
        return {
          back: string(run.back, `${p}.back`),
          left: string(run.left, `${p}.left`),
          right: string(run.right, `${p}.right`),
          ...maybe(
            "up",
            optional(run, "up", p, (x, q) => number(x, q)),
          ),
        };
      }),
    ),
    ...maybe("label", optional(rec, "label", path, string)),
    ...maybe("categories", optional(rec, "categories", path, strings)),
    ...maybe(
      "flat",
      optional(rec, "flat", path, (v, p) =>
        typeof v === "boolean" ? v : fail(p, "true or false"),
      ),
    ),
    ...maybe(
      "connectors",
      optional(rec, "connectors", path, (v, p) =>
        array(v, p).map((c, i) => connectorDef(c, `${p}[${i}]`)),
      ),
    ),
    ...maybe(
      "envelope",
      optional(rec, "envelope", path, (v, p) => {
        const env = record(v, p, ["size", "min"]);
        return {
          size: vec3(env.size, `${p}.size`, positive),
          ...maybe(
            "min",
            optional(env, "min", p, (m, mp) => vec3(m, mp)),
          ),
        };
      }),
    ),
    ...maybe(
      "behaviours",
      optional(rec, "behaviours", path, (v, p) =>
        array(v, p).map((b, i) => behaviourSpec(b, `${p}[${i}]`)),
      ),
    ),
  };
}

function versionedId(value: unknown, path: string): string {
  const id = string(value, path);
  if (!/^[^@\s]+@[^@\s]+$/.test(id))
    fail(path, 'a versioned id such as "shelf@1"');
  return id;
}

function strings(value: unknown, path: string): string[] {
  return array(value, path).map((v, i) => string(v, `${path}[${i}]`));
}

function slotOn(value: unknown, path: string): SlotOn {
  const rec = record(value, path, ["slot", "along", "up", "yaw"]);
  return {
    slot: string(rec.slot, `${path}.slot`),
    along: number(rec.along, `${path}.along`),
    up: number(rec.up, `${path}.up`),
    ...maybe("yaw", optional(rec, "yaw", path, number)),
  };
}

function catalogTemplate(value: unknown, path: string): CatalogTemplate {
  const rec = record(value, path, [
    "id",
    "label",
    "categories",
    "slots",
    "anchor",
    "joinDistance",
    "membersMoveAlone",
    "slotTypes",
  ]);
  return {
    id: versionedId(rec.id, `${path}.id`),
    ...maybe("label", optional(rec, "label", path, string)),
    ...maybe("categories", optional(rec, "categories", path, strings)),
    slots: array(rec.slots, `${path}.slots`).map((v, i) => {
      const p = `${path}.slots[${i}]`;
      const slot = record(v, p, [
        "id",
        "categories",
        "fill",
        "transform",
        "on",
        "slotType",
      ]);
      return {
        id: string(slot.id, `${p}.id`),
        categories: strings(slot.categories, `${p}.categories`),
        ...maybe("fill", optional(slot, "fill", p, versionedId)),
        ...maybe("transform", optional(slot, "transform", p, transform)),
        ...maybe("on", optional(slot, "on", p, slotOn)),
        ...maybe("slotType", optional(slot, "slotType", p, string)),
      };
    }),
    ...maybe("anchor", optional(rec, "anchor", path, string)),
    ...maybe("joinDistance", optional(rec, "joinDistance", path, positive)),
    ...maybe(
      "membersMoveAlone",
      optional(rec, "membersMoveAlone", path, (v, p) =>
        typeof v === "boolean" ? v : fail(p, "true or false"),
      ),
    ),
    ...maybe(
      "slotTypes",
      optional(rec, "slotTypes", path, (v, p) =>
        Object.fromEntries(
          Object.entries(record(v, p)).map(([name, def]) => {
            const at = `${p}.${name}`;
            const r = record(def, at, ["arrangement"]);
            return [
              name,
              maybe("arrangement", optional(r, "arrangement", at, string)),
            ];
          }),
        ),
      ),
    ),
  };
}

/** Reads a catalog from JSON data, or throws a `ParseError` saying what is wrong and where. */
export function parseCatalog(value: unknown, path = "catalog"): Catalog {
  const rec = record(value, path, [
    "name",
    "label",
    "connectorKinds",
    "types",
    "templates",
    "checks",
    "exchangeGroups",
    "rowTypes",
  ]);
  const kinds = record(rec.connectorKinds, `${path}.connectorKinds`);
  const connectorKinds: Record<string, ConnectorKind> = {};
  for (const [name, kind] of Object.entries(kinds)) {
    const p = `${path}.connectorKinds.${name}`;
    const k = record(kind, p, ["matesWith", "releases"]);
    const releases = optional(k, "releases", p, (v, q) => {
      const way = string(v, q);
      if (way !== "up" && way !== "down" && way !== "facing")
        throw new ParseError(`${q}: expected "up", "down" or "facing"`);
      return way;
    });
    connectorKinds[name] = {
      matesWith: array(k.matesWith, `${p}.matesWith`).map((m, i) =>
        string(m, `${p}.matesWith[${i}]`),
      ),
      ...maybe("releases", releases),
    };
  }
  return {
    name: string(rec.name, `${path}.name`),
    ...maybe("label", optional(rec, "label", path, string)),
    connectorKinds,
    types: array(rec.types, `${path}.types`).map((t, i) =>
      catalogType(t, `${path}.types[${i}]`),
    ),
    ...maybe(
      "templates",
      optional(rec, "templates", path, (v, p) =>
        array(v, p).map((t, i) => catalogTemplate(t, `${p}[${i}]`)),
      ),
    ),
    ...maybe(
      "checks",
      optional(rec, "checks", path, (v, p) =>
        array(v, p).map((t, i) => catalogCheck(t, `${p}[${i}]`)),
      ),
    ),
    ...maybe(
      "exchangeGroups",
      optional(rec, "exchangeGroups", path, (v, p) =>
        array(v, p).map((g, i) => exchangeGroup(g, `${p}[${i}]`)),
      ),
    ),
    ...maybe(
      "rowTypes",
      optional(rec, "rowTypes", path, (v, p) =>
        array(v, p).map((r, i) => rowType(r, `${p}[${i}]`)),
      ),
    ),
  };
}

function rowType(value: unknown, path: string): CatalogRowType {
  const rec = record(value, path, ["id", "label", "behaviours", "members"]);
  const specs = (key: string) =>
    maybe(
      key,
      optional(rec, key, path, (v, p) =>
        array(v, p).map((b, i) => behaviourSpec(b, `${p}[${i}]`)),
      ),
    );
  return {
    id: versionedId(rec.id, `${path}.id`),
    ...maybe("label", optional(rec, "label", path, string)),
    ...specs("behaviours"),
    ...specs("members"),
  };
}

function exchangeGroup(value: unknown, path: string): CatalogExchangeGroup {
  const rec = record(value, path, ["id", "label", "types"]);
  return {
    id: versionedId(rec.id, `${path}.id`),
    ...maybe("label", optional(rec, "label", path, string)),
    types: array(rec.types, `${path}.types`).map((t, i) =>
      string(t, `${path}.types[${i}]`),
    ),
  };
}

function catalogCheck(value: unknown, path: string): CatalogCheck {
  const rec = record(value, path, ["id", "advice", "spacing"]);
  const p = `${path}.spacing`;
  const spacing = record(rec.spacing, p, [
    "from",
    "to",
    "toLineEnd",
    "atLeast",
  ]);
  const to = optional(spacing, "to", p, string);
  const toLineEnd = optional(spacing, "toLineEnd", p, (v, q) =>
    v === true ? (true as const) : fail(q, "true"),
  );
  if ((to === undefined) === (toLineEnd === undefined)) {
    fail(p, "either `to` or `toLineEnd`");
  }
  return {
    id: versionedId(rec.id, `${path}.id`),
    advice: string(rec.advice, `${path}.advice`),
    spacing: {
      from: string(spacing.from, `${p}.from`),
      ...maybe("to", to),
      ...maybe("toLineEnd", toLineEnd),
      atLeast: positive(spacing.atLeast, `${p}.atLeast`),
    },
  };
}

/** Reads a command from JSON data, or throws a `ParseError` saying what is wrong and where. */
export function parseCommand(value: unknown, path = "command"): Command {
  const rec = record(value, path);
  const only = (...keys: string[]) => record(rec, path, ["type", ...keys]);
  switch (rec.type) {
    case "CreateEntity":
      only(
        "id",
        "label",
        "instanceOf",
        "transform",
        "container",
        "parent",
        "template",
        "rowType",
        "selectsFirst",
        "ext",
      );
      return {
        type: "CreateEntity",
        id: string(rec.id, `${path}.id`),
        ...maybe("label", optional(rec, "label", path, string)),
        ...maybe("instanceOf", optional(rec, "instanceOf", path, string)),
        ...maybe("transform", optional(rec, "transform", path, transform)),
        ...maybe("container", optional(rec, "container", path, string)),
        ...maybe("parent", optional(rec, "parent", path, string)),
        ...maybe("template", optional(rec, "template", path, string)),
        ...maybe("rowType", optional(rec, "rowType", path, string)),
        ...maybe(
          "selectsFirst",
          optional(rec, "selectsFirst", path, (v, p): true =>
            v === true ? true : fail(p, "true"),
          ),
        ),
        ...maybe("ext", optional(rec, "ext", path, domainComponents)),
      };
    case "SetDomainComponent":
      only("entity", "component", "value");
      return {
        type: "SetDomainComponent",
        entity: string(rec.entity, `${path}.entity`),
        component: componentName(rec.component, `${path}.component`),
        ...maybe("value", optional(rec, "value", path, json)),
      };
    case "SetContainer":
      only("entity", "container");
      return {
        type: "SetContainer",
        entity: string(rec.entity, `${path}.entity`),
        ...maybe("container", optional(rec, "container", path, string)),
      };
    case "SetSelectsFirst":
      only("entity", "selectsFirst");
      return {
        type: "SetSelectsFirst",
        entity: string(rec.entity, `${path}.entity`),
        ...maybe(
          "selectsFirst",
          optional(rec, "selectsFirst", path, (v, p): true =>
            v === true ? true : fail(p, "true"),
          ),
        ),
      };
    case "SetArrangement":
      only("group", "arrangement");
      return {
        type: "SetArrangement",
        group: string(rec.group, `${path}.group`),
        ...maybe("arrangement", optional(rec, "arrangement", path, string)),
      };
    case "SetParent":
      only("entity", "parent", "transform");
      return {
        type: "SetParent",
        entity: string(rec.entity, `${path}.entity`),
        ...maybe("parent", optional(rec, "parent", path, string)),
        ...maybe("transform", optional(rec, "transform", path, transform)),
      };
    case "AddToGroup":
      only("group", "member", "slot");
      return {
        type: "AddToGroup",
        group: string(rec.group, `${path}.group`),
        member: string(rec.member, `${path}.member`),
        ...maybe("slot", optional(rec, "slot", path, string)),
      };
    case "RemoveFromGroup":
      only("group", "member");
      return {
        type: "RemoveFromGroup",
        group: string(rec.group, `${path}.group`),
        member: string(rec.member, `${path}.member`),
      };
    case "SetSlotTypeArticle":
      only("group", "slotType", "article");
      return {
        type: "SetSlotTypeArticle",
        group: string(rec.group, `${path}.group`),
        slotType: string(rec.slotType, `${path}.slotType`),
        article: string(rec.article, `${path}.article`),
      };
    case "SetSlotFollows": {
      only("group", "slot", "follows");
      if (typeof rec.follows !== "boolean")
        fail(`${path}.follows`, "true or false");
      return {
        type: "SetSlotFollows",
        group: string(rec.group, `${path}.group`),
        slot: string(rec.slot, `${path}.slot`),
        follows: rec.follows,
      };
    }
    case "Connect":
      only("from", "to", "along", "up", "yaw");
      return {
        type: "Connect",
        from: connectorRef(rec.from, `${path}.from`),
        to: connectorRef(rec.to, `${path}.to`),
        ...maybe(
          "along",
          optional(rec, "along", path, (v, p) => number(v, p)),
        ),
        ...maybe(
          "up",
          optional(rec, "up", path, (v, p) => number(v, p)),
        ),
        ...maybe(
          "yaw",
          optional(rec, "yaw", path, (v, p) => number(v, p)),
        ),
      };
    case "Slide": {
      only("from", "to", "along", "up", "yaw", "with");
      const move = (r: Rec, at: string) => ({
        from: connectorRef(r.from, `${at}.from`),
        to: connectorRef(r.to, `${at}.to`),
        along: number(r.along, `${at}.along`),
        ...maybe(
          "up",
          optional(r, "up", at, (v, p) => number(v, p)),
        ),
        ...maybe(
          "yaw",
          optional(r, "yaw", at, (v, p) => number(v, p)),
        ),
      });
      const others = optional(rec, "with", path, (v, p) =>
        array(v, p).map((item, i) =>
          move(
            record(item, `${p}[${i}]`, ["from", "to", "along", "up", "yaw"]),
            `${p}[${i}]`,
          ),
        ),
      );
      return {
        type: "Slide",
        ...move(rec, path),
        ...maybe("with", others),
      };
    }
    case "Disconnect":
      only("from", "to");
      return {
        type: "Disconnect",
        from: connectorRef(rec.from, `${path}.from`),
        to: connectorRef(rec.to, `${path}.to`),
      };
    case "ClearTransform":
      only("entity");
      return {
        type: "ClearTransform",
        entity: string(rec.entity, `${path}.entity`),
      };
    case "MoveEntity":
      only("entity", "transform");
      return {
        type: "MoveEntity",
        entity: string(rec.entity, `${path}.entity`),
        transform: transform(rec.transform, `${path}.transform`),
      };
    case "InstallCatalog":
      only("catalog");
      return {
        type: "InstallCatalog",
        catalog: parseCatalog(rec.catalog, `${path}.catalog`),
      };
    case "AttachBehaviour":
      only("entity", "behaviour");
      return {
        type: "AttachBehaviour",
        entity: string(rec.entity, `${path}.entity`),
        behaviour: behaviourSpec(rec.behaviour, `${path}.behaviour`),
      };
    case "DetachBehaviour":
      only("entity", "behaviour");
      return {
        type: "DetachBehaviour",
        entity: string(rec.entity, `${path}.entity`),
        behaviour: string(rec.behaviour, `${path}.behaviour`),
      };
    case "DeleteEntity":
      only("entity");
      return {
        type: "DeleteEntity",
        entity: string(rec.entity, `${path}.entity`),
      };
    default:
      return fail(
        `${path}.type`,
        "one of CreateEntity, AddToGroup, RemoveFromGroup, SetContainer, SetSelectsFirst, SetArrangement, SetParent, Connect, Disconnect, Slide, MoveEntity, InstallCatalog, AttachBehaviour, DetachBehaviour, DeleteEntity, SetSlotTypeArticle, SetSlotFollows, SetDomainComponent",
      );
  }
}
