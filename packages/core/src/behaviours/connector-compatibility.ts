import type { Behaviour } from "../api.js";
import { lookupConnector, refLabel } from "../connectors.js";

/**
 * Rejects a mate between connectors whose kinds do not fit. Two kinds fit when either
 * lists the other in its `matesWith`. No parameters.
 */
export const connectorCompatibility: Behaviour<Record<string, never>> = {
  type: "connector-compatibility",

  parse: () => ({ ok: true, params: {} }),

  validate(command, _entity, model) {
    if (command.type !== "Connect") return [];
    const from = lookupConnector(model, command.from);
    const to = lookupConnector(model, command.to);
    if (!from.ok || !to.ok) return []; // the core reports these
    const a = from.def.kind;
    const b = to.def.kind;
    const fits =
      model.connectorKinds.get(a)?.matesWith.includes(b) ||
      model.connectorKinds.get(b)?.matesWith.includes(a);
    if (fits) return [];
    return [
      {
        code: "connector-incompatible",
        message: `${refLabel(command.from)} (${a}) cannot mate with ${refLabel(command.to)} (${b})`,
        entity: command.from.entity,
      },
    ];
  },
};
