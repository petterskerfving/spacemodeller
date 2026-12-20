// Opening the page: the catalogs on offer, loaded through the products SDK, then the local
// demo or a shared model, which must exist. A shared model made before a catalog was offered gets what it
// lacks as one step (see "Products domain: catalogs behind an API" in the spec).

import { addCatalogs, missingFrom } from "@space-model/authoring";
import type { Catalog } from "@space-model/core";
import type { LoadedCatalog } from "@space-model/products";
import {
  arrangeSlotGroups,
  markWindowGroups,
  unarrangedSlotGroups,
  unmarkedWindowGroups,
} from "@space-model/products/modules";
import { setAssetCatalogs } from "./assets.js";
import { ulid } from "./ids.js";
import { open, perform, type Remote } from "./remote.js";
import { type Session, setDemoCatalogs, startDemoSession } from "./session.js";

export interface Opened {
  session: Session;
  /** What opening did besides, such as adding catalogs the model lacked. */
  notice?: { tone: "ok" | "error"; text: string };
}

/** Opens the local demo, or `remote`, with the catalogs `loaded` from the SDK. */
export async function openWith(
  loaded: readonly LoadedCatalog[],
  remote: Remote | undefined,
  newId: () => string = ulid,
): Promise<Opened> {
  const catalogs = loaded.map((l) => l.catalog);
  setDemoCatalogs(catalogs);
  setAssetCatalogs(loaded);
  if (!remote) return { session: startDemoSession() };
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
  // "Moving a whole slot type"). Another browser may have done either first; either way
  // the view goes on.
  let session = opened.session;
  for (const [needed, step] of [
    [unmarkedWindowGroups, markWindowGroups],
    [unarrangedSlotGroups, arrangeSlotGroups],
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
): Promise<Opened> {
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
