// Which palette sections are closed, kept in the browser between visits. See "Palette
// sections" in the spec.

/** The key under which the closed sections are stored. */
export const CLOSED_KEY = "space-modeller.palette.closed";

/** The palette's section listing the models on the server. */
export const MODELS = "models";

/** The palette's section for drawing rooms, which no catalog brings. */
export const ROOMS = "rooms";

/** The keys of the closed sections in `storage`; none if it has none or cannot be read. */
export function readClosed(
  storage: Pick<Storage, "getItem"> | undefined,
): Set<string> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(CLOSED_KEY) ?? "[]");
    return new Set(
      Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Keeps `closed` in `storage`; a storage that refuses (full, or private) is ignored. */
export function writeClosed(
  storage: Pick<Storage, "setItem"> | undefined,
  closed: ReadonlySet<string>,
): void {
  try {
    storage?.setItem(CLOSED_KEY, JSON.stringify([...closed].sort()));
  } catch {
    // Only the open state is lost.
  }
}

/** `closed` with `key` closed or opened. */
export function toggled(
  closed: ReadonlySet<string>,
  key: string,
  open: boolean,
): Set<string> {
  const next = new Set(closed);
  if (open) next.delete(key);
  else next.add(key);
  return next;
}

/** The browser's local storage, if the page may use it. */
export function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}
