// The interaction state as a stream: actions in, states out, folded by the pure
// `reduce` (`actions$.pipe(scan(reduce))`). Platform-free: a client's view subscribes
// to `state$`, or reads `state`, and sends actions with `dispatch`.

import { BehaviorSubject, type Observable, Subject, scan } from "rxjs";
import { distinctUntilChanged } from "rxjs/operators";
import {
  type InteractionAction,
  type InteractionState,
  reduce,
} from "./state.js";

export interface Interaction {
  /** Every state, the current one first to a new subscriber; a repeat is not sent. */
  readonly state$: Observable<InteractionState>;
  /** The current state. */
  readonly state: InteractionState;
  /** Sends an action; the state has changed when it returns. */
  dispatch(action: InteractionAction): void;
  /** Stops taking actions. */
  close(): void;
}

/** An interaction starting at `initial`. */
export function createInteraction(initial: InteractionState): Interaction {
  const actions$ = new Subject<InteractionAction>();
  const states = new BehaviorSubject(initial);
  const folding = actions$.pipe(scan(reduce, initial)).subscribe(states);
  const state$ = states.pipe(distinctUntilChanged());
  return {
    state$,
    get state() {
      return states.getValue();
    },
    dispatch: (action) => actions$.next(action),
    close() {
      folding.unsubscribe();
      actions$.complete();
    },
  };
}
