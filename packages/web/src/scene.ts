// The 3D projection: what to draw for a model. Reads the model, never changes it.

import {
  type ConnectorDef,
  type ConnectorRef,
  type EntityId,
  type Model,
  type TypeRef,
  type Vec3,
  worldTransform,
} from "@space-model/core";

export interface PartView {
  readonly id: EntityId;
  readonly type: TypeRef;
  readonly position: Vec3;
  readonly yaw: number;
  /** The type's envelope, drawn as a box: the spec's bounding-box representation. */
  readonly size: Vec3;
}

/** A connector the selected part could attach to, where it is in the world. */
export interface Spot {
  readonly key: string;
  readonly ref: ConnectorRef;
  readonly position: Vec3;
}

/** Rotates about the vertical axis; positive yaw turns +x towards -z, as in the core. */
function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/** Where a part is, or undefined while it has no path of mates to an anchored part. */
function placement(model: Model, id: EntityId) {
  try {
    return worldTransform(model, id);
  } catch {
    return undefined;
  }
}

/** Placed parts with an envelope, in a stable order. */
export function parts(model: Model): PartView[] {
  const out: PartView[] = [];
  for (const [id, entity] of model.entities) {
    const type = entity.components.instanceOf;
    const size = type ? model.types.get(type)?.envelope?.size : undefined;
    const at = type && size ? placement(model, id) : undefined;
    if (!type || !size || !at) continue;
    out.push({ id, type, position: at.position, yaw: at.yaw, size });
  }
  return out;
}

/**
 * A connector's position in the part's local axes. Mirrors the lattice rule in the
 * spec ("Lattice connectors"); the core does not export its own version yet.
 */
function localPosition(
  def: ConnectorDef,
  at?: readonly [number, number],
): Vec3 {
  const offset: Vec3 =
    def.grid && at
      ? rotateY(
          [0, at[1] * def.grid.pitch, at[0] * def.grid.pitch],
          def.frame.yaw ?? 0,
        )
      : [0, 0, 0];
  return add(def.frame.position, offset);
}

/** Every connector address of a definition: one, or one per lattice point. */
function addresses(
  def: ConnectorDef,
): (readonly [number, number] | undefined)[] {
  if (!def.grid) return [undefined];
  const out: [number, number][] = [];
  for (let column = 0; column < def.grid.columns; column++) {
    for (let row = 0; row < def.grid.rows; row++) out.push([column, row]);
  }
  return out;
}

/** Connector kinds the given kind can mate with, as the catalog declares them. */
function compatibleKinds(model: Model, kind: string): Set<string> {
  const out = new Set(model.connectorKinds.get(kind)?.matesWith ?? []);
  for (const [other, def] of model.connectorKinds) {
    if (def.matesWith.includes(kind)) out.add(other);
  }
  return out;
}

/** Connector kinds that any connector of `type` can mate with, as the catalog declares them. */
export function kindsMatingWith(model: Model, type: TypeRef): Set<string> {
  const out = new Set<string>();
  for (const def of model.types.get(type)?.connectors ?? []) {
    for (const k of compatibleKinds(model, def.kind)) out.add(k);
  }
  return out;
}

/**
 * The connectors a new part attaches with: those it needs (marked required in its type),
 * or all of them if it needs none. Lattice connectors are left out, since a new part
 * cannot say which lattice point to use. A view's choice of gesture, not a model rule:
 * hanging a shelf pin from a shelf by its ledge is valid, but leaves its peg open.
 */
export function attachingConnectors(
  model: Model,
  type: TypeRef,
): ConnectorDef[] {
  const plain = (model.types.get(type)?.connectors ?? []).filter(
    (c) => !c.grid,
  );
  const required = plain.filter((c) => c.required);
  return required.length > 0 ? required : plain;
}

/** Open connectors on placed parts whose kind passes `keep`, where they are in the world. */
export function openConnectors(
  model: Model,
  keep: (kind: string) => boolean = () => true,
): Spot[] {
  const out: Spot[] = [];
  for (const [id, entity] of model.entities) {
    const typeRef = entity.components.instanceOf;
    const defs = typeRef ? (model.types.get(typeRef)?.connectors ?? []) : [];
    const relevant = defs.filter((d) => keep(d.kind));
    if (relevant.length === 0) continue;
    const at = placement(model, id);
    if (!at) continue;
    const mates = entity.components.mates ?? [];
    for (const def of relevant) {
      for (const address of addresses(def)) {
        const taken = mates.some(
          (m) =>
            m.connector === def.name &&
            m.at?.[0] === address?.[0] &&
            m.at?.[1] === address?.[1],
        );
        if (taken) continue;
        const ref: ConnectorRef = address
          ? { entity: id, connector: def.name, at: address }
          : { entity: id, connector: def.name };
        out.push({
          key: `${id}/${def.name}${address ? `/${address.join(",")}` : ""}`,
          ref,
          position: add(
            at.position,
            rotateY(localPosition(def, address), at.yaw),
          ),
        });
      }
    }
  }
  return out;
}

/**
 * Where a new part of `type` could go: open connectors on placed parts whose kind the
 * catalog lists as compatible with one of the type's own connectors. This is a hint
 * for the pointer only. Clicking a spot sends commands, and the core decides.
 */
export function spots(model: Model, type: TypeRef): Spot[] {
  const wanted = new Set<string>();
  for (const def of attachingConnectors(model, type)) {
    for (const k of compatibleKinds(model, def.kind)) wanted.add(k);
  }
  return openConnectors(model, (kind) => wanted.has(kind));
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
