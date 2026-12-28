import type { Behaviour } from "../api.js";

/**
 * Does nothing: `Connect` itself refuses connectors whose kinds do not fit. The name is
 * still taken, since published types carry it and a published type never changes; new
 * types leave it out. No parameters.
 */
export const connectorCompatibility: Behaviour<Record<string, never>> = {
  type: "connector-compatibility",
  parse: () => ({ ok: true, params: {} }),
};
