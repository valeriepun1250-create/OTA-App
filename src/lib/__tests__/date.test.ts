import { describe, expect, it } from "vitest";
import { getHongKongTimestamp, isBeforeS1BatchCutoff } from "../date";

describe("getHongKongTimestamp", () => {
  it("converts 08:55 Hong Kong time to the same day's 00:55 UTC", () => {
    const cutoff = getHongKongTimestamp("2026-12-22", "08:55");
    expect(new Date(cutoff).toISOString()).toBe("2026-12-22T00:55:00.000Z");
    expect(isBeforeS1BatchCutoff(Date.parse("2026-12-22T08:54:59.999+08:00"), "2026-12-22")).toBe(true);
    expect(isBeforeS1BatchCutoff(Date.parse("2026-12-22T08:55:00+08:00"), "2026-12-22")).toBe(false);
    expect(isBeforeS1BatchCutoff(Date.parse("2026-12-22T08:55:01+08:00"), "2026-12-22")).toBe(false);
  });
});
