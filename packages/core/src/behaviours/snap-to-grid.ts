import type { Behaviour } from "../api.js";

type Axis = "x" | "y" | "z";
interface Params {
  pitch: number;
  axes: readonly Axis[];
}

const AXES: readonly Axis[] = ["x", "y", "z"];

/** Snaps the position of a created entity to a grid: `{ type, pitch, axes? }`, axes default to x and z. */
export const snapToGrid: Behaviour<Params> = {
  type: "snap-to-grid",

  parse(spec) {
    const { pitch, axes = ["x", "z"] } = spec;
    if (typeof pitch !== "number" || !Number.isFinite(pitch) || pitch <= 0) {
      return {
        ok: false,
        error: "snap-to-grid needs a positive numeric pitch",
      };
    }
    if (
      !Array.isArray(axes) ||
      axes.length === 0 ||
      !axes.every((a) => AXES.includes(a))
    ) {
      return {
        ok: false,
        error: "snap-to-grid axes must be a non-empty list of x, y, z",
      };
    }
    return { ok: true, params: { pitch, axes: axes as readonly Axis[] } };
  },

  adjust(command, _entity, _model, { pitch, axes }) {
    if (command.type !== "CreateEntity" || !command.transform) return command;
    const snap = (value: number, axis: Axis) =>
      // + 0 turns -0 into 0
      axes.includes(axis) ? Math.round(value / pitch) * pitch + 0 : value;
    const [x, y, z] = command.transform.position;
    return {
      ...command,
      transform: {
        ...command.transform,
        position: [snap(x, "x"), snap(y, "y"), snap(z, "z")],
      },
    };
  },
};
