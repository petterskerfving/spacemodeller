// The web view's hold on the interaction layer: React reads the layer's state and sends
// it actions; the state itself is the layer's (see "Interaction layer" in the spec).

import {
  createInteraction,
  type Interaction,
  type InteractionState,
  initialState,
  type Selection,
} from "@space-model/interaction";
import { useCallback, useState, useSyncExternalStore } from "react";
import { animationFrameScheduler } from "rxjs";
import { demoCatalogs, type Session } from "./session.js";

/** The interaction for `initial`, made once, and its current state. */
export function useInteraction(
  initial: Session,
): [Interaction, InteractionState] {
  const [interaction] = useState(() =>
    // A dragged item's preview is worked out at most once a frame.
    createInteraction(initialState(initial, demoCatalogs()), {
      frame: animationFrameScheduler,
    }),
  );
  // Not closed on unmount: it holds nothing outside itself, and React's strict mode
  // unmounts and mounts again once in development, which would leave it closed.
  const subscribe = useCallback(
    (changed: () => void) => {
      const sub = interaction.state$.subscribe(changed);
      return () => sub.unsubscribe();
    },
    [interaction],
  );
  const state = useSyncExternalStore(subscribe, () => interaction.state);
  return [interaction, state];
}

type One = "chosen" | "slotLevelFor" | "runLevelFor" | "plane";
const actionFor = {
  chosen: "choose",
  slotLevelFor: "slot-level",
  runLevelFor: "run-level",
  plane: "plane",
} as const;

/**
 * A setter for one entity of the selection, as `useState` gives one: a value, or a
 * function of the current one.
 */
export function useSelectionSetter(
  interaction: Interaction,
  key: One,
): (
  next:
    | string
    | undefined
    | ((current: string | undefined) => string | undefined),
) => void {
  return useCallback(
    (next) => {
      const value =
        typeof next === "function"
          ? next((interaction.state.selection as Selection)[key])
          : next;
      const type = actionFor[key];
      interaction.dispatch(
        type === "choose"
          ? { type, ...(value === undefined ? {} : { entity: value }) }
          : type === "plane"
            ? { type, ...(value === undefined ? {} : { plane: value }) }
            : { type, ...(value === undefined ? {} : { entity: value }) },
      );
    },
    [interaction, key],
  );
}
