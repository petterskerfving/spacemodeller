import { describe, expect, it } from "vitest";
import { ulid } from "../src/ids.js";

describe("ulid", () => {
  it("makes 26-character ULIDs that sort by time", () => {
    const early = ulid(1_000, () => new Uint8Array(16));
    const late = ulid(2_000, () => new Uint8Array(16).fill(255));
    expect(early).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(early < late).toBe(true);
  });

  it("is the same for the same time and bytes", () => {
    const bytes = () => new Uint8Array(16).fill(7);
    expect(ulid(42, bytes)).toBe(ulid(42, bytes));
  });
});
