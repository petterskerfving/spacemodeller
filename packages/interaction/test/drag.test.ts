import { type Ray, startSession } from "@space-model/authoring";
import { firstValueFrom, take, toArray, VirtualTimeScheduler } from "rxjs";
import { describe, expect, it } from "vitest";
import {
  askFor,
  createInteraction,
  current,
  type InteractionAction,
  type InteractionState,
  initialState,
  type PaletteDrag,
  reduce,
  shownPreview,
  tryDrag,
} from "../src/index.js";
import { catalog, seed, session } from "./fixtures.js";

/** A ray from above, pointing straight down at (x, z). */
const down = (x: number, z: number): Ray => ({
  origin: [x, 10, z],
  direction: [0, -1, 0],
});
const up: Ray = { origin: [0, 1, 0], direction: [0, 1, 0] };

const start = initialState(session());
const run = (...actions: InteractionAction[]): InteractionState =>
  actions.reduce(reduce, start);

describe("the ask a drag makes of the place intent", () => {
  it("aims with the ray, at where it meets the floor, snapped to the step", () => {
    const ray = down(1.234, -0.456);
    expect(askFor(session(), ray, { step: 0.5, yaw: 0 })).toEqual({
      aim: ray,
      at: [1, 0, -0.5],
      step: 0.5,
      yaw: 0,
    });
  });

  it("is only aimed where the ray meets no floor", () => {
    expect(askFor(session(), up, {})).toEqual({ aim: up });
  });
});

describe("dragging in the reducer", () => {
  it("starts with the item and no ray, so nothing is previewed", () => {
    const s = run({ type: "drag", item: "box@1", ask: { step: 0.01 } });
    expect(s.drag).toEqual({ item: "box@1", ask: { step: 0.01 } });
  });

  it("does nothing to aim or drop without a drag", () => {
    expect(run({ type: "aim", ray: down(0, 0) })).toBe(start);
    expect(run({ type: "drop" })).toBe(start);
    expect(run({ type: "cancel" })).toBe(start);
  });

  it("takes a preview for its ray and session, and refuses a stale one", () => {
    const first = down(0, 0);
    const second = down(1, 0);
    const aimed = run(
      { type: "drag", item: "box@1" },
      { type: "aim", ray: first },
    );
    const old = tryDrag(aimed.session, "box@1", first, {});
    const moved = reduce(aimed, { type: "aim", ray: second });
    // The ray moved on before the preview was worked out: it is dropped.
    expect(reduce(moved, { type: "preview", preview: old })).toBe(moved);
    const fresh = tryDrag(moved.session, "box@1", second, {});
    const shown = reduce(moved, { type: "preview", preview: fresh });
    expect(shown.drag?.preview).toBe(fresh);
    // The session moved on under it: stale too.
    const other = session();
    const later = reduce(shown, { type: "session", session: other });
    const stale = tryDrag(shown.session, "box@1", second, {});
    expect(reduce(later, { type: "preview", preview: stale })).toBe(later);
  });

  it("shows the last preview while a newer ray is worked out", () => {
    const first = down(0, 0);
    let s = run({ type: "drag", item: "box@1" }, { type: "aim", ray: first });
    const preview = tryDrag(s.session, "box@1", first, {});
    s = reduce(s, { type: "preview", preview });
    expect(current(s, s.drag as PaletteDrag)).toBe(true);
    s = reduce(s, { type: "aim", ray: down(1, 0) });
    expect(s.drag?.preview).toBe(preview);
    expect(current(s, s.drag as PaletteDrag)).toBe(false);
    // Dropped meanwhile, it is worked out for the newest ray, not the one shown.
    s = reduce(s, { type: "drop" });
    expect(s.dropped?.ask.at).toEqual([1, 0, 0]);
  });

  it("forgets the ray and its preview off the scene, not where it fitted", () => {
    const ray = down(0, 0);
    let s = run({ type: "drag", item: "box@1" }, { type: "aim", ray });
    const preview = tryDrag(s.session, "box@1", ray, {});
    s = reduce(s, { type: "preview", preview });
    expect(reduce(s, { type: "aim" }).drag).toEqual({
      item: "box@1",
      ask: {},
      fitted: preview,
    });
  });

  it("drops where the place intent accepts it, for the client to commit", () => {
    const ray = down(2, 1);
    const s = run(
      { type: "drag", item: "box@1" },
      { type: "aim", ray },
      { type: "drop" },
    );
    expect(s.drag).toBeUndefined();
    expect(s.session).toBe(start.session);
    expect(s.dropped?.seq).toBe(1);
    expect(s.dropped?.item).toBe("box@1");
    expect(s.dropped?.ask).toEqual({ aim: ray, at: [2, 0, 1] });
    expect(s.dropped?.result.ok).toBe(true);
  });

  it("drops with the refusal where the place intent refuses it", () => {
    const s = run(
      { type: "drag", item: "box@1" },
      { type: "aim", ray: up },
      { type: "drop" },
    );
    expect(s.dropped?.result.ok).toBe(false);
    if (s.dropped?.result.ok === false)
      expect(s.dropped.result.violations[0]?.code).toBe("nowhere-asked");
  });

  it("uses the preview when it is current, and counts each drop", () => {
    const ray = down(0, 0);
    let s = run({ type: "drag", item: "box@1" }, { type: "aim", ray });
    const preview = tryDrag(s.session, "box@1", ray, {});
    s = reduce(s, { type: "preview", preview });
    s = reduce(s, { type: "drop" });
    expect(s.dropped?.result).toBe(preview.result);
    s = [
      { type: "drag", item: "box@1" } as const,
      { type: "aim", ray } as const,
      { type: "drop" } as const,
    ].reduce(reduce, s);
    expect(s.dropped?.seq).toBe(2);
  });

  it("drops nothing back over the palette, or when cancelled", () => {
    const off = run(
      { type: "drag", item: "box@1" },
      { type: "aim", ray: down(0, 0) },
      { type: "aim" },
      { type: "drop" },
    );
    expect(off.drag).toBeUndefined();
    expect(off.dropped).toBeUndefined();
    const esc = run(
      { type: "drag", item: "box@1" },
      { type: "aim", ray: down(0, 0) },
      { type: "cancel" },
    );
    expect(esc.drag).toBeUndefined();
    expect(esc.dropped).toBeUndefined();
  });
});

describe("a palette drag stays where it last fitted", () => {
  const fits = down(2, 1);
  /** Aimed where it fits, its preview worked out, then where it does not. */
  const refusedAfterFitting = () => {
    let s = run({ type: "drag", item: "box@1" }, { type: "aim", ray: fits });
    s = reduce(s, {
      type: "preview",
      preview: tryDrag(s.session, "box@1", fits, {}),
    });
    s = reduce(s, { type: "aim", ray: up });
    return reduce(s, {
      type: "preview",
      preview: tryDrag(s.session, "box@1", up, {}),
    });
  };

  it("shows where it last fitted while the newest place is refused", () => {
    const s = refusedAfterFitting();
    const drag = s.drag as PaletteDrag;
    expect(drag.preview?.result.ok).toBe(false);
    expect(shownPreview(drag)?.ray).toBe(fits);
    expect(shownPreview(drag)?.result.ok).toBe(true);
  });

  it("drops where it last fitted", () => {
    const s = reduce(refusedAfterFitting(), { type: "drop" });
    expect(s.dropped?.result.ok).toBe(true);
    expect(s.dropped?.ask).toEqual({ aim: fits, at: [2, 0, 1] });
  });

  it("works the place it last fitted out again when the session moved on", () => {
    let s = refusedAfterFitting();
    s = reduce(s, { type: "session", session: session() });
    s = reduce(s, { type: "drop" });
    expect(s.dropped?.result.ok).toBe(true);
    expect(s.dropped?.ask.at).toEqual([2, 0, 1]);
  });

  it("forgets where it last fitted once the session moved on to where it no longer fits", () => {
    // A session with no box to place: nowhere fits.
    const none = startSession(
      { ...catalog, types: catalog.types.filter((t) => t.id !== "box@1") },
      seed,
      { actor: "test" },
    );
    let s = reduce(refusedAfterFitting(), { type: "session", session: none });
    const drag = s.drag as PaletteDrag;
    expect(drag.fitted).toBeUndefined();
    // No blue ghost where the drop would place nothing.
    expect(shownPreview(drag)?.result.ok).not.toBe(true);
    s = reduce(s, { type: "drop" });
    expect(s.dropped?.result.ok).toBe(false);
  });

  it("keeps where it last fitted, worked out on the new session, where it still fits", () => {
    const moved = session();
    const s = reduce(refusedAfterFitting(), {
      type: "session",
      session: moved,
    });
    const drag = s.drag as PaletteDrag;
    expect(drag.fitted?.session).toBe(moved);
    expect(drag.fitted?.ray).toBe(fits);
    expect(shownPreview(drag)?.result.ok).toBe(true);
  });

  it("over the palette, shows nothing and drops nothing", () => {
    let s = reduce(refusedAfterFitting(), { type: "aim" });
    expect(shownPreview(s.drag as PaletteDrag)).toBeUndefined();
    s = reduce(s, { type: "drop" });
    expect(s.drag).toBeUndefined();
    expect(s.dropped).toBeUndefined();
  });

  it("back over the scene where it won't fit, stays and drops where it last fitted", () => {
    let s = reduce(refusedAfterFitting(), { type: "aim" });
    s = reduce(s, { type: "aim", ray: up });
    s = reduce(s, {
      type: "preview",
      preview: tryDrag(s.session, "box@1", up, {}),
    });
    const drag = s.drag as PaletteDrag;
    expect(drag.preview?.result.ok).toBe(false);
    expect(shownPreview(drag)?.ray).toBe(fits);
    s = reduce(s, { type: "drop" });
    expect(s.dropped?.result.ok).toBe(true);
    expect(s.dropped?.ask).toEqual({ aim: fits, at: [2, 0, 1] });
  });

  it("Esc places nothing, wherever it last fitted", () => {
    const s = reduce(refusedAfterFitting(), { type: "cancel" });
    expect(s.drag).toBeUndefined();
    expect(s.dropped).toBeUndefined();
  });

  it("follows the ray again where it fits again", () => {
    let s = refusedAfterFitting();
    const again = down(-1, 0);
    s = reduce(s, { type: "aim", ray: again });
    s = reduce(s, {
      type: "preview",
      preview: tryDrag(s.session, "box@1", again, {}),
    });
    expect(shownPreview(s.drag as PaletteDrag)?.ray).toBe(again);
    expect(s.drag?.fitted?.ray).toBe(again);
  });
});

describe("dragging in the stream", () => {
  it("works out one preview a frame, for the newest ray only", () => {
    const frame = new VirtualTimeScheduler();
    const i = createInteraction(start, { frame });
    const previews: unknown[] = [];
    const sub = i.state$.subscribe((s) => {
      if (s.drag?.preview && !previews.includes(s.drag.preview))
        previews.push(s.drag.preview);
    });
    i.dispatch({ type: "drag", item: "box@1" });
    i.dispatch({ type: "aim", ray: down(0, 0) });
    i.dispatch({ type: "aim", ray: down(1, 0) });
    const newest = down(2, 0);
    i.dispatch({ type: "aim", ray: newest });
    expect(i.state.drag?.preview).toBeUndefined();
    frame.flush();
    expect(previews).toHaveLength(1);
    expect(i.state.drag?.preview?.ray).toBe(newest);
    expect(i.state.drag?.preview?.result.ok).toBe(true);
    sub.unsubscribe();
    i.close();
  });

  it("works the preview out again when the session moves on under it", () => {
    const frame = new VirtualTimeScheduler();
    const i = createInteraction(start, { frame });
    i.dispatch({ type: "drag", item: "box@1" });
    i.dispatch({ type: "aim", ray: down(0, 0) });
    frame.flush();
    const other = session();
    i.dispatch({ type: "session", session: other });
    expect(i.state.drag?.preview?.session).not.toBe(other);
    frame.flush();
    expect(i.state.drag?.preview?.session).toBe(other);
    i.close();
  });

  it("tells each drop once, and not one made before subscribing", async () => {
    const i = createInteraction(start);
    const drop = (x: number) => {
      i.dispatch({ type: "drag", item: "box@1" });
      i.dispatch({ type: "aim", ray: down(x, 0) });
      i.dispatch({ type: "drop" });
    };
    drop(0);
    const told = firstValueFrom(i.drops$.pipe(take(2), toArray()));
    drop(1);
    i.dispatch({ type: "choose", entity: "a" });
    drop(2);
    expect((await told).map((d) => d.seq)).toEqual([2, 3]);
    i.close();
  });
});
