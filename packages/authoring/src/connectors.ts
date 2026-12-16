// Questions about connectors that actions need: which are open, where they are in the
// world, which kinds mate. Reads the model, never changes it.

import {
  type ConnectorDef,
  type ConnectorRef,
  type EntityId,
  type Model,
  type TypeRef,
  type Vec3,
  worldTransform,
} from "@space-model/core";

/** An open connector on a placed part, and where it is in the world. */
export interface Place {
  /** Stable and unique per connector address, such as `panel-left/hole/2,6`. */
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
export function placement(model: Model, id: EntityId) {
  try {
    return worldTransform(model, id);
  } catch {
    return undefined;
  }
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
export function addresses(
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
export function compatibleKinds(model: Model, kind: string): Set<string> {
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
 * or all of them if it needs none. A connector required only when something it could
 * mate with is there (`"when-available"`) is not needed here: a kitchen section with no
 * room attaches by its sides as by its back. Lattice connectors are left out, since a new part
 * cannot say which lattice point to use. A choice of action, not a model rule: hanging a
 * shelf pin from a shelf by its ledge is valid, but leaves its peg open.
 */
export function attachingConnectors(
  model: Model,
  type: TypeRef,
): ConnectorDef[] {
  const plain = (model.types.get(type)?.connectors ?? []).filter(
    (c) => !c.grid && !c.line && !c.surface,
  );
  const required = plain.filter((c) => c.required === true);
  return required.length > 0 ? required : plain;
}

/** True when the connector (at that lattice point, if any) has a mate. */
export function isMated(model: Model, ref: ConnectorRef): boolean {
  const mates = model.entities.get(ref.entity)?.components.mates ?? [];
  return mates.some(
    (m) =>
      m.connector === ref.connector &&
      m.at?.[0] === ref.at?.[0] &&
      m.at?.[1] === ref.at?.[1],
  );
}

/** Where a connector of a placed part is in the world, or undefined. */
export function connectorPosition(
  model: Model,
  ref: ConnectorRef,
): Vec3 | undefined {
  const typeRef = model.entities.get(ref.entity)?.components.instanceOf;
  const def = typeRef
    ? model.types
        .get(typeRef)
        ?.connectors?.find((c) => c.name === ref.connector)
    : undefined;
  const at = placement(model, ref.entity);
  if (!def || !at) return undefined;
  return add(at.position, rotateY(localPosition(def, ref.at), at.yaw));
}

/** Open connectors on placed parts whose kind passes `keep`, where they are in the world. */
export function openConnectors(
  model: Model,
  keep: (kind: string) => boolean = () => true,
): Place[] {
  const out: Place[] = [];
  for (const [id, entity] of model.entities) {
    const typeRef = entity.components.instanceOf;
    const defs = typeRef ? (model.types.get(typeRef)?.connectors ?? []) : [];
    // Lines and surfaces are left out: attaching a part to one (choosing where on it) is
    // not built yet; parts are mated with lines by Connect and moved along them by slide.
    const relevant = defs.filter((d) => !d.line && !d.surface && keep(d.kind));
    if (relevant.length === 0) continue;
    const at = placement(model, id);
    if (!at) continue;
    for (const def of relevant) {
      for (const address of addresses(def)) {
        const ref: ConnectorRef = address
          ? { entity: id, connector: def.name, at: address }
          : { entity: id, connector: def.name };
        if (isMated(model, ref)) continue;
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

/** A type that can support a required connector, and its connector that mates with it. */
export interface Support {
  readonly type: TypeRef;
  readonly connector: string;
}

/**
 * The types whose parts could meet the required connector `connector` of `type`: those
 * with a connector, not on a lattice, whose kind the catalog lists as compatible. A
 * shelf's seat is met by a shelf pin's ledge. `type` itself is left out: a part never
 * brings a part of its own type as its support. Only the first such connector of each
 * type is named. Supporting parts are added only when exactly one type fits.
 */
export function supportsFor(
  model: Model,
  type: TypeRef,
  connector: string,
): Support[] {
  const def = model.types
    .get(type)
    ?.connectors?.find(
      (c) => c.name === connector && c.required === true && !c.grid,
    );
  if (!def) return [];
  const kinds = compatibleKinds(model, def.kind);
  const out: Support[] = [];
  for (const [id, candidate] of model.types) {
    if (id === type) continue;
    const mating = (candidate.connectors ?? []).find(
      (c) => !c.grid && kinds.has(c.kind),
    );
    if (mating) out.push({ type: id, connector: mating.name });
  }
  return out;
}

/**
 * The connectors of `type` that are always required (`required: true`) and not on a
 * lattice; one required only when available is the model's to judge (`incomplete`).
 */
export function requiredConnectors(
  model: Model,
  type: TypeRef,
): ConnectorDef[] {
  return (model.types.get(type)?.connectors ?? []).filter(
    (c) => c.required === true && !c.grid,
  );
}

/**
 * The ways a new part of `type` can be attached through a supporting part: the required
 * connector of the part, the one type that supports it, and the connectors that support
 * attaches with (not the one that meets the part). A shelf attaches through a pin's peg.
 */
export function supportedAttachments(
  model: Model,
  type: TypeRef,
): { required: string; support: Support; attachWith: ConnectorDef[] }[] {
  const out: {
    required: string;
    support: Support;
    attachWith: ConnectorDef[];
  }[] = [];
  for (const def of requiredConnectors(model, type)) {
    const supports = supportsFor(model, type, def.name);
    const support = supports[0];
    if (supports.length !== 1 || !support) continue;
    const attachWith = attachingConnectors(model, support.type).filter(
      (c) => c.name !== support.connector,
    );
    out.push({ required: def.name, support, attachWith });
  }
  return out;
}

/**
 * Where a new part of `type` could go: open connectors on placed parts whose kind the
 * catalog lists as compatible with one of the connectors it attaches with, or with one
 * its supporting parts attach with (a shelf can go where its pins could: in a hole). A
 * hint only; attaching there sends commands, and the core decides.
 */
export function placesFor(model: Model, type: TypeRef): Place[] {
  const wanted = new Set<string>();
  const attachWith = [
    ...attachingConnectors(model, type),
    ...supportedAttachments(model, type).flatMap((a) => a.attachWith),
  ];
  for (const def of attachWith) {
    for (const k of compatibleKinds(model, def.kind)) wanted.add(k);
  }
  return openConnectors(model, (kind) => wanted.has(kind));
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
