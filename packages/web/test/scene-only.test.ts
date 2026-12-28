import { describe, expect, it } from "vitest";
import { togglesSceneOnly } from "../src/scene-only.js";

const press = (
  key: string,
  more: Partial<{
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    repeat: boolean;
    target: EventTarget | null;
  }> = {},
) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  target: null,
  ...more,
});

describe("scene only", () => {
  it("toggles on H, either case", () => {
    expect(togglesSceneOnly(press("h"))).toBe(true);
    expect(togglesSceneOnly(press("H"))).toBe(true);
  });

  it("ignores other keys", () => {
    expect(togglesSceneOnly(press("f"))).toBe(false);
    expect(togglesSceneOnly(press("Escape"))).toBe(false);
  });

  it("ignores H with a modifier, so browser shortcuts still work", () => {
    expect(togglesSceneOnly(press("h", { metaKey: true }))).toBe(false);
    expect(togglesSceneOnly(press("h", { ctrlKey: true }))).toBe(false);
    expect(togglesSceneOnly(press("h", { altKey: true }))).toBe(false);
  });

  it("ignores a held key, so it does not flicker", () => {
    expect(togglesSceneOnly(press("h", { repeat: true }))).toBe(false);
  });

  it("ignores H typed into a text field", () => {
    const input = { tagName: "INPUT" } as unknown as EventTarget;
    const area = { tagName: "textarea" } as unknown as EventTarget;
    const editable = {
      tagName: "DIV",
      isContentEditable: true,
    } as unknown as EventTarget;
    expect(togglesSceneOnly(press("h", { target: input }))).toBe(false);
    expect(togglesSceneOnly(press("h", { target: area }))).toBe(false);
    expect(togglesSceneOnly(press("h", { target: editable }))).toBe(false);
    const button = { tagName: "BUTTON" } as unknown as EventTarget;
    expect(togglesSceneOnly(press("h", { target: button }))).toBe(true);
  });
});
