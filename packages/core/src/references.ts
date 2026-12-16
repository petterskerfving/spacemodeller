// Models referencing models (see "Placing a model by reference" in the spec). A model
// placed in another is one entity there, a wrapper: its `reference/model` component says
// which model, which version of it and which group in it, and the connection points that
// group offered at that version. The reference is generic: it knows nothing of what the
// referenced model holds. Every editor carries `referenceModule`, which derives the
// wrapper's connectors from what is stored, so it mates like any part.

import type {
  DerivedConnector,
  DomainModule,
  EntityId,
  Json,
  Model,
  Transform,
} from "./api.js";

/** The component on a wrapper entity. */
export const REFERENCE = "reference/model";

/** A connection point the referenced group offers, in the referenced model's world. */
export interface OfferedConnector {
  /** `<part>.<connector>`, the part in the referenced model. */
  readonly name: string;
  readonly kind: string;
  readonly frame: Required<Transform>;
  readonly required?: boolean | "when-available";
}

/** What a wrapper entity stores. */
export interface ModelReference {
  /** The referenced model's name on the server. */
  readonly model: string;
  /** The version pinned: the number of actions in the referenced model's log. */
  readonly version: number;
  /**
   * The group in the referenced model that is placed; left out, the whole model is,
   * so whatever is added to it later is placed too.
   */
  readonly group?: EntityId;
  /** What the group offered at that version. */
  readonly connectors: readonly OfferedConnector[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function finite(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new Error(`${what} must be a finite number`);
  return v;
}

function parseConnector(v: unknown, i: number): OfferedConnector {
  if (!isRecord(v)) throw new Error(`connectors[${i}] must be an object`);
  const { name, kind, frame, required } = v;
  if (typeof name !== "string" || name === "")
    throw new Error(`connectors[${i}].name must be a non-empty string`);
  if (typeof kind !== "string" || kind === "")
    throw new Error(`connectors[${i}].kind must be a non-empty string`);
  if (!isRecord(frame) || !Array.isArray(frame.position))
    throw new Error(`connectors[${i}].frame must have a position`);
  const p = frame.position;
  if (p.length !== 3)
    throw new Error(`connectors[${i}].frame.position must have 3 numbers`);
  const position: [number, number, number] = [
    finite(p[0], `connectors[${i}].frame.position`),
    finite(p[1], `connectors[${i}].frame.position`),
    finite(p[2], `connectors[${i}].frame.position`),
  ];
  const yaw = finite(frame.yaw ?? 0, `connectors[${i}].frame.yaw`);
  if (
    required !== undefined &&
    required !== true &&
    required !== false &&
    required !== "when-available"
  )
    throw new Error(
      `connectors[${i}].required must be true, false or "when-available"`,
    );
  return {
    name,
    kind,
    frame: { position, yaw },
    ...(required === undefined ? {} : { required }),
  };
}

/** Reads a stored reference; throws, saying what is wrong, on a bad value. */
export function parseReference(value: unknown): ModelReference {
  if (!isRecord(value)) throw new Error("must be an object");
  const { model, version, group, connectors } = value;
  if (typeof model !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(model))
    throw new Error("model must be a model's name");
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    throw new Error("version must be a whole number from 1");
  if (group !== undefined && (typeof group !== "string" || group === ""))
    throw new Error("group must be an entity id");
  if (!Array.isArray(connectors)) throw new Error("connectors must be a list");
  const parsed = connectors.map(parseConnector);
  const names = new Set<string>();
  for (const c of parsed) {
    if (names.has(c.name))
      throw new Error(`connector ${c.name} is given twice`);
    names.add(c.name);
  }
  return {
    model,
    version,
    ...(group === undefined ? {} : { group }),
    connectors: parsed,
  };
}

/** The reference an entity is a wrapper for, if it is one. */
export function modelReferenceOf(
  model: Model,
  id: EntityId,
): ModelReference | undefined {
  const value = model.entities.get(id)?.components.ext?.[REFERENCE];
  return value === undefined ? undefined : (value as unknown as ModelReference);
}

/** True if the entity places another model by reference. */
export function isModelReference(model: Model, id: EntityId): boolean {
  return modelReferenceOf(model, id) !== undefined;
}

/** The module every editor carries for model references. */
export const referenceModule: DomainModule = {
  name: "reference",
  components: {
    [REFERENCE]: (value) => parseReference(value) as unknown as Json,
  },
  connectors(model: Model, id: EntityId): readonly DerivedConnector[] {
    return modelReferenceOf(model, id)?.connectors ?? [];
  },
};
