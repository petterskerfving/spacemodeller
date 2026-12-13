// Furniture domain: dining. A table and chairs, placed together as a dining set, and the
// first parts drawn with real assets. See "Furniture domain: dining" in the spec.

import {
  type Catalog,
  parseCatalog,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import diningJson from "../catalogs/dining.json" with { type: "json" };
import setsJson from "../catalogs/dining-sets.json" with { type: "json" };

/** The dining table and chair, with their origin at the bottom centre and front at +z. */
export const diningCatalog: Catalog = parseCatalog(diningJson, "dining");

/** Where a chair could stand, relative to its table. A suggestion, not a connector. */
export interface ChairSpot {
  readonly position: Vec3;
  readonly yaw: number;
}

/** A table and the chair to put at each of its suggested spots, placed as a whole. */
export interface DiningSet {
  readonly id: string;
  readonly label: string;
  readonly table: TypeRef;
  readonly chair: TypeRef;
}

export interface DiningData {
  /** Suggested chair spots per table type. */
  readonly chairSpots: ReadonlyMap<TypeRef, readonly ChairSpot[]>;
  readonly sets: readonly DiningSet[];
}

/** An asset file for a type version and the purposes it serves. */
export interface AssetEntry {
  readonly type: TypeRef;
  readonly purposes: readonly string[];
  /** File name in this package's `assets` folder. */
  readonly file: string;
  readonly source: string;
  readonly licence: string;
}

function fail(path: string, expected: string): never {
  throw new Error(`${path}: expected ${expected}`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(path, "an object");
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, "a list");
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value === "") fail(path, "a text");
  return value;
}

function finite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    fail(path, "a number");
  return value;
}

/**
 * Reads the dining data (chair spots and sets), or throws saying what is wrong and where.
 * Every type it names must be in `catalog`, and every set's table must have spots.
 */
export function parseDiningData(
  value: unknown,
  catalog: Catalog,
  path = "dining-sets",
): DiningData {
  const known = new Set(catalog.types.map((t) => t.id));
  const type = (v: unknown, p: string) => {
    const id = text(v, p);
    if (!known.has(id)) fail(p, `a type in the ${catalog.name} catalog`);
    return id;
  };
  const rec = record(value, path);
  const tables = record(rec.tables, `${path}.tables`);
  const chairSpots = new Map<TypeRef, readonly ChairSpot[]>();
  for (const [id, entry] of Object.entries(tables)) {
    const p = `${path}.tables.${id}`;
    type(id, p);
    const spots = list(record(entry, p).chairSpots, `${p}.chairSpots`).map(
      (s, i) => {
        const sp = `${p}.chairSpots[${i}]`;
        const spot = record(s, sp);
        const position = list(spot.position, `${sp}.position`);
        if (position.length !== 3) fail(`${sp}.position`, "three numbers");
        return {
          position: position.map((n, k) =>
            finite(n, `${sp}.position[${k}]`),
          ) as unknown as Vec3,
          yaw: finite(spot.yaw, `${sp}.yaw`),
        };
      },
    );
    chairSpots.set(id, spots);
  }
  const sets = list(rec.sets, `${path}.sets`).map((s, i) => {
    const p = `${path}.sets[${i}]`;
    const set = record(s, p);
    const table = type(set.table, `${p}.table`);
    if (!chairSpots.has(table)) fail(`${p}.table`, "a table with chair spots");
    return {
      id: text(set.id, `${p}.id`),
      label: text(set.label, `${p}.label`),
      table,
      chair: type(set.chair, `${p}.chair`),
    };
  });
  return { chairSpots, sets };
}

export const diningData: DiningData = parseDiningData(setsJson, diningCatalog);

/** The assets in this package, by type version and purpose. */
export const assetManifest: readonly AssetEntry[] = manifestJson.assets;

/** The asset file for a type version and purpose, if this package has one. */
export function assetFor(type: TypeRef, purpose: string): string | undefined {
  return assetManifest.find(
    (a) => a.type === type && a.purposes.includes(purpose),
  )?.file;
}

export {
  dragTarget,
  footprintDistance,
  isChair,
  isTable,
  LEAVE_DISTANCE,
  moveChair,
  placeDiningSet,
  relativeTo,
  setForChairAt,
  setOf,
  tableOf,
} from "./actions.js";
