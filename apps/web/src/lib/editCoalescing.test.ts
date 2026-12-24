import { describe, expect, it } from "vitest";
import type { FieldDto } from "@sfb/shared";
import { typingSignature } from "./editCoalescing";

const field: FieldDto = { id: "f", type: "TEXT", label: "Name", required: false, order: 0, config: {} };

describe("typingSignature", () => {
  it("groups keystrokes in the same box", () => {
    expect(typingSignature(field, { label: "Names" })).toBe("f:label");
    expect(typingSignature(field, { config: { placeholder: "a" } })).toBe("f:config.placeholder");
  });

  it("keeps toggles as separate steps", () => {
    expect(typingSignature(field, { required: true })).toBeNull();
  });
});
