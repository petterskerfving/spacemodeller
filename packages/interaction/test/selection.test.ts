import { describe, expect, it } from "vitest";
import {
  addSelects,
  clickSelects,
  levelUp,
  selectionPath,
} from "../src/index.js";
import { session } from "./fixtures.js";

const model = session().editor.model;

describe("the drill-down rule", () => {
  it("goes through the groups a part is in, outermost first", () => {
    expect(selectionPath(model, "a")).toEqual(["set", "inner", "a"]);
    expect(selectionPath(model, "loose")).toEqual(["loose"]);
  });

  it("stops at a group marked to be selected first, though it lists no members", () => {
    expect(selectionPath(model, "win1")).toEqual(["windows", "win1"]);
  });

  it("selects the group first, then the window, then another window of it", () => {
    expect(clickSelects(model, undefined, "win1")).toBe("windows");
    expect(clickSelects(model, "windows", "win1")).toBe("win1");
    expect(clickSelects(model, "win1", "win1")).toBe("win1");
    expect(clickSelects(model, "win1", "win2")).toBe("win2");
    expect(clickSelects(model, "a", "win2")).toBe("windows");
  });

  it("drills down a level a click, and Esc goes back up", () => {
    expect(clickSelects(model, undefined, "a")).toBe("set");
    expect(clickSelects(model, "set", "a")).toBe("inner");
    expect(clickSelects(model, "inner", "a")).toBe("a");
    expect(clickSelects(model, "a", "b")).toBe("b");
    expect(levelUp(model, "a")).toBe("inner");
    expect(levelUp(model, "win1")).toBe("windows");
    expect(levelUp(model, "windows")).toBeUndefined();
  });

  it("adds at the depth of the selection", () => {
    expect(addSelects(model, "a", "b")).toBe("b");
    expect(addSelects(model, undefined, "b")).toBe("set");
    expect(addSelects(model, "loose", "b")).toBe("set");
  });
});
