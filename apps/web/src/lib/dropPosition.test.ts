import { describe, expect, it } from "vitest";
import { dropSide } from "./dropPosition";

const rect = { left: 100, top: 100, width: 200, height: 80 };

describe("dropSide", () => {
  it("uses the top and bottom halves of a full-width card", () => {
    expect(dropSide(rect, { x: 290, y: 110 }, true)).toBe("before");
    expect(dropSide(rect, { x: 110, y: 170 }, true)).toBe("after");
  });

  it("uses the left and right halves of a narrower card", () => {
    expect(dropSide(rect, { x: 110, y: 170 }, false)).toBe("before");
    expect(dropSide(rect, { x: 290, y: 110 }, false)).toBe("after");
  });
});
