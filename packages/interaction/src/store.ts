// The interaction state as a stream: actions in, states out, folded by the pure
// `reduce` (`actions$.pipe(scan(reduce))`). Platform-free: a client's view subscribes
// to `state$`, or reads `state`, and sends actions with `dispatch`.

import {
  asapScheduler,
  auditTime,
  BehaviorSubject,
  defer,
  filter,
  map,
  type Observable,
  type SchedulerLike,
  Subject,
  scan,
} from "rxjs";
import { distinctUntilChanged } from "rxjs/operators";
import { type PaletteDrop, tryDrag } from "./drag.js";
import {
  current,
  type InteractionAction,
  type InteractionState,
  reduce,
} from "./state.js";

export interface Interaction {
  /** Every state, the current one first to a new subscriber; a repeat is not sent. */
  readonly state$: Observable<InteractionState>;
  /** The current state. */
  readonly state: InteractionState;
  /** Each drag dropped onto the scene from now on, once, for the client to commit. */
  readonly drops$: Observable<PaletteDrop>;
  /** Sends an action; the state has changed when it returns. */
  dispatch(action: InteractionAction): void;
  /** Stops taking actions. */
  close(): void;
}

export interface InteractionOptions {
  /**
   * When a dragged item's preview is worked out: once per tick of this scheduler, for
   * the newest ray only, so rays that come faster are dropped unworked. A client with a
   * screen passes its frame scheduler (`animationFrameScheduler` in a browser); by
   * default, once the code running now has finished.
   */
  readonly frame?: SchedulerLike;
}

/** An interaction starting at `initial`. */
export function createInteraction(
  initial: InteractionState,
  options: InteractionOptions = {},
): Interaction {
  const actions$ = new Subject<InteractionAction>();
  const states = new BehaviorSubject(initial);
  const folding = actions$.pipe(scan(reduce, initial)).subscribe(states);
  const state$ = states.pipe(distinctUntilChanged());
  const dispatch = (action: InteractionAction) => actions$.next(action);
  // The drag's preview: each new ray, or a session moved on under it, worked out with
  // the place intent at most once a frame, on the newest state; one gone stale before it
  // is taken is refused by `reduce`.
  const previewing = state$
    .pipe(
      filter((s) => s.drag?.ray !== undefined && !current(s, s.drag)),
      auditTime(0, options.frame ?? asapScheduler),
      map(() => states.getValue()),
      filter((s) => s.drag?.ray !== undefined && !current(s, s.drag)),
    )
    .subscribe((s) => {
      const drag = s.drag;
      if (drag?.ray === undefined) return;
      dispatch({
        type: "preview",
        preview: tryDrag(s.session, drag.item, drag.ray, drag.ask),
      });
    });
  // From the drop the state holds when subscribed to, which is not told again.
  const drops$ = defer(() => {
    const told = states.getValue().dropped;
    return state$.pipe(
      map((s) => s.dropped),
      distinctUntilChanged(),
      filter((d): d is PaletteDrop => d !== undefined && d !== told),
    );
  });
  return {
    state$,
    get state() {
      return states.getValue();
    },
    drops$,
    dispatch,
    close() {
      previewing.unsubscribe();
      folding.unsubscribe();
      actions$.complete();
    },
  };
}
