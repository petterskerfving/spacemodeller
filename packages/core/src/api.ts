// Phase 1 core API: declarations only, agreed in docs/spec.md ("Core API, phase 1").
// Implementations follow; until then the story test in packages/storage fails.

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
  | { type: "Connect"; from: ConnectorRef; to: ConnectorRef };

export interface Violation {
  code: string;
  message: string;
  entity?: EntityId;
}

export type DispatchResult =
  | { ok: true; changes: readonly unknown[] }
  | { ok: false; violations: readonly Violation[] };

/** Read-only, immutable model state. */
export interface Model {
  readonly entities: ReadonlyMap<EntityId, unknown>;
}

/**
 * Data a domain package hands to the core. Plain JSON-serialisable data, never code:
 * connector kinds with compatibility rules, and part types with connectors and behaviours.
 * Only the top level is fixed; the inner shapes are defined with types and connectors.
 */
export interface Catalog {
  readonly name: string;
  readonly connectorKinds: Readonly<
    Record<string, { readonly matesWith: readonly string[] }>
  >;
  readonly types: readonly CatalogType[];
}

export interface CatalogType {
  /** Versioned id, such as "shelf@1". */
  readonly id: TypeRef;
  readonly label?: string;
}

export interface Editor {
  install(catalog: Catalog): void;
  dispatch(command: Command): DispatchResult;
  /** Replaced, never mutated: a rejected command leaves it identical. */
  readonly model: Model;
  /** Accepted commands only. */
  readonly log: readonly Command[];
}

export declare function createEditor(options: { actor: string }): Editor;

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
