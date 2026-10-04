import type { Command, Model } from "./api.js";
import { resolve } from "./commands.js";
import { applyChanges } from "./model.js";

/**
 * The model a command would produce by its own effect, before behaviours react, or
 * undefined if the command is not valid. For behaviours that judge a command by its result.
 */
export function previewCommand(
  model: Model,
  command: Command,
): Model | undefined {
  const resolved = resolve(model, command);
  return resolved.ok ? applyChanges(model, resolved.changes) : undefined;
}
