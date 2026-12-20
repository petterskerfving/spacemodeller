// Opening the page: the catalogs on offer, loaded through the products SDK, then the local
// demo or a shared model, which must exist, with the store the view changes it through:
// the one place the web view chooses between local and shared (see "One store, local or
// shared" in the spec). A shared model made before a catalog was offered gets what it
// lacks as one step (see "Products domain: catalogs behind an API" in the spec).

import {
  addCatalogs,
  formRows,
  missingFrom,
  rowlessRuns,
  standRows,
  unstoodRows,
} from "@space-model/authoring";
import type { Catalog, LogEntry } from "@space-model/core";
import type { LoadedCatalog } from "@space-model/products";
import {
  arrangeSlotGroups,
  markWindowGroups,
  unarrangedSlotGroups,
  unmarkedWindowGroups,
} from "@space-model/products/modules";
import { setAssetCatalogs } from "./assets.js";
import { ulid } from "./ids.js";
import {
  createLocalStore,
  createOutbox,
  open,
  perform,
  type Remote,
  type Store,
} from "./remote.js";
import { type Session, setDemoCatalogs, startDemoSession } from "./session.js";

export interface Opened {
  /** The session as opened, which `store` shows at first. */
  session: Session;
  /** What the view changes the model through, local or shared. */
  store: Store;
  /** What opening did besides, such as adding catalogs the model lacked. */
  notice?: { tone: "ok" | "error"; text: string };
}

/**
 * What others send to a shared model, from the entries after the first `after`: each
 * batch to `onEntries`, and `onDeleted` once if the model is deleted. Returns how to stop.
 */
export type Stream = (
  remote: Remote,
  after: number,
  onEntries: (entries: readonly LogEntry[]) => void,
  onDeleted: () => void,
) => () => void;

/**
 * Opens the local demo, or `remote`, with the catalogs `loaded` from the SDK, and the
 * store for it. A shared model's store takes in what `stream` brings, if given, and is
 * closed when the model is deleted.
 */
export async function openWith(
  loaded: readonly LoadedCatalog[],
  remote: Remote | undefined,
  newId: () => string = ulid,
  stream?: Stream,
): Promise<Opened> {
  const catalogs = loaded.map((l) => l.catalog);
  setDemoCatalogs(catalogs);
  setAssetCatalogs(loaded);
  if (!remote) {
    const session = startDemoSession();
    return { session, store: createLocalStore(session) };
  }
  const shared = await openShared(remote, catalogs, newId);
  const outbox = createOutbox(remote, shared.session);
  stream?.(
    remote,
    shared.session.editor.log.length,
    (entries) => outbox.receive(entries),
    () => outbox.close(`${remote.model} was deleted on the server`),
  );
  return { ...shared, store: outbox };
}

/** `remote` opened, with what it lacks added. */
async function openShared(
  remote: Remote,
  catalogs: readonly Catalog[],
  newId: () => string,
): Promise<Omit<Opened, "store">> {
  // A model that does not exist is not made here: `open` throws `MissingModel`.
  const editor = await open(remote);
  const opened = await addMissingCatalogs(
    remote,
    startDemoSession({ actor: remote.actor, editor, newId }),
    catalogs,
  );
  // Window groups made before they were marked to be selected first get the mark, once
  // (see "Select a group first, then drill down" in the spec); the chairs and benches of
  // dining sets placed before their templates named an arrangement get it, once (see
  // "Moving a whole slot type"); parts lined up side by side before rows were entities
  // get their rows, and the parts of rows made before every part stood on its wall stand
  // on it, once (see "Rows are entities"). Another browser may have done any of
  // them first; either way the view goes on.
  let session = opened.session;
  for (const [needed, step] of [
    [unmarkedWindowGroups, markWindowGroups],
    [unarrangedSlotGroups, arrangeSlotGroups],
    [rowlessRuns, formRows],
    [unstoodRows, standRows],
  ] as const) {
    if (needed(session.editor.model).length === 0) continue;
    const current = session;
    session = (await perform(remote, () => current, step)).session;
  }
  return { ...opened, session };
}

/** `session` with the catalogs on offer it lacks added as one step, and what to say. */
async function addMissingCatalogs(
  remote: Remote,
  session: Session,
  catalogs: readonly Catalog[],
): Promise<Omit<Opened, "store">> {
  if (!catalogs.some((c) => missingFrom(session.editor.model, c)))
    return { session };
  const performed = await perform(
    remote,
    () => session,
    (s) => addCatalogs(s, catalogs),
  );
  if (performed.ok) {
    return {
      session: performed.session,
      notice: { tone: "ok", text: `${performed.result.step.label}.` },
    };
  }
  // Another browser may have added them first; anything else is worth saying.
  const refusal = performed.violations.find(
    (v) => v.code !== "nothing-missing",
  );
  return refusal
    ? {
        session: performed.session,
        notice: {
          tone: "error",
          text: `Could not add the catalogs this model lacks (${refusal.message}); what they offer cannot be placed.`,
        },
      }
    : { session: performed.session };
}
