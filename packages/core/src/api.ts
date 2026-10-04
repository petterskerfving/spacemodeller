// Core API types, agreed in docs/spec.md ("Core API, phase 1").
// Functions still declared here (billOfMaterials, renderText) have
// no implementation yet; the story test in packages/storage fails until they exist.

export type EntityId = string;
/** A type at a version, such as "shelf@1". */
export type TypeRef = string;
export type Vec3 = readonly [x: number, y: number, z: number];

/** Metres, float64. Rotation is yaw (radians about the vertical axis) for now. */
export interface Transform {
  position: Vec3;
  yaw?: number;
}

export interface ConnectorRef {
  entity: EntityId;
  connector: string;
  /** Integer lattice coordinates [column, row], for connectors on a lattice. */
  at?: readonly [column: number, row: number];
}

export interface ConnectorKind {
  /** Connector kinds this kind can be mated with. */
  readonly matesWith: readonly string[];
}

/**
 * Data a domain package hands to the core. Plain JSON-serialisable data, never code:
 * connector kinds with compatibility rules, and part types with connectors and behaviours.
 * Only the top level is fixed; the inner shapes are defined with types and connectors.
 */
export interface Catalog {
  readonly name: string;
  readonly connectorKinds: Readonly<Record<string, ConnectorKind>>;
  readonly types: readonly CatalogType[];
}

export interface CatalogType {
  /** Versioned id, such as "shelf@1". */
  readonly id: TypeRef;
  readonly label?: string;
  readonly connectors?: readonly ConnectorDef[];
}

/**
 * A named connector on a part type. Two connected connectors have coinciding frames,
 * so the catalog chooses frames (position and yaw, in the part's local axes) to make
 * parts end up facing the right way.
 */
export interface ConnectorDef {
  readonly name: string;
  /** Key of a connector kind in the catalog. */
  readonly kind: string;
  readonly frame: Transform;
  /**
   * Makes this a lattice of connectors addressed by integer `at: [column, row]`
   * (0 <= column < columns, 0 <= row < rows). The connector at [column, row] sits at
   * `frame.position + (0, row * pitch, column * pitch)` in the connector's own frame
   * axes, so the offset turns with `frame.yaw`.
   */
  readonly grid?: {
    readonly pitch: number;
    readonly columns: number;
    readonly rows: number;
  };
}

export type Command =
  | {
      type: "CreateEntity";
      id: EntityId;
      label?: string;
      instanceOf?: TypeRef;
      transform?: Transform;
    }
  | { type: "AddToGroup"; group: EntityId; member: EntityId }
  /** `from` is the part being placed; `to` is the side already in place. */
  | { type: "Connect"; from: ConnectorRef; to: ConnectorRef }
  /** Makes a catalog's types and connector kinds available to the model. */
  | { type: "InstallCatalog"; catalog: Catalog };

export interface Violation {
  code: string;
  message: string;
  entity?: EntityId;
}

/** What an entity is follows from its components. */
export interface Components {
  label?: string;
  transform?: Transform;
  /** The type this entity is an instance of. */
  instanceOf?: TypeRef;
  /** Logical membership: the entities in this group. */
  members?: readonly EntityId[];
  /** Mates this entity takes part in, recorded on both sides. */
  mates?: readonly Mate[];
}

/** One side's view of a connection between two connectors. */
export interface Mate {
  /** This entity's connector. */
  connector: string;
  at?: readonly [column: number, row: number];
  /** The connector on the other side. */
  other: ConnectorRef;
}

export interface Entity {
  readonly id: EntityId;
  readonly components: Readonly<Components>;
}

/** Read-only, immutable model state. */
export interface Model {
  readonly entities: ReadonlyMap<EntityId, Entity>;
  readonly types: ReadonlyMap<TypeRef, CatalogType>;
  readonly connectorKinds: ReadonlyMap<string, ConnectorKind>;
}

/**
 * A resolved effect of a command. Replay applies changes and never re-runs
 * behaviour code, so saved designs do not shift when behaviours change.
 */
export type Change =
  /** Sets components on an entity, creating it if it does not exist. */
  | { kind: "set"; entity: EntityId; set: Readonly<Components> }
  | { kind: "type-added"; type: CatalogType }
  | { kind: "connector-kind-added"; name: string; definition: ConnectorKind };

export interface LogEntry {
  /** Starts at 1. */
  seq: number;
  actor: string;
  /** The intent as sent. */
  command: Command;
  /** The resolved effect. */
  changes: readonly Change[];
}

export type DispatchResult =
  | { ok: true; changes: readonly Change[] }
  | { ok: false; violations: readonly Violation[] };

export interface Editor {
  /** Dispatches an `InstallCatalog` command. */
  install(catalog: Catalog): DispatchResult;
  dispatch(command: Command): DispatchResult;
  /** Replaced, never mutated: a rejected command leaves it identical. */
  readonly model: Model;
  /** Accepted commands only. */
  readonly log: readonly LogEntry[];
}

export declare function worldTransform(
  model: Model,
  id: EntityId,
): Required<Transform>;

/** Counts physical parts by type, sorted by type id. Non-physical entities are excluded. */
export declare function billOfMaterials(
  model: Model,
): { type: TypeRef; count: number }[];

export declare function renderText(
  model: Model,
  options: { root: EntityId },
): string;
