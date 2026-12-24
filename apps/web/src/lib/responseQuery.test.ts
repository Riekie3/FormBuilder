import { describe, expect, it } from "vitest";
import { EMPTY_QUERY, toQueryString } from "./responseQuery";

describe("toQueryString", () => {
  it("leaves out anything not set", () => {
    expect(toQueryString({ ...EMPTY_QUERY, filters: [{ fieldId: "a", value: "" }] })).toBe("");
  });

  it("covers whole days", () => {
    const params = new URLSearchParams(toQueryString({ ...EMPTY_QUERY, from: "2026-03-09", to: "2026-03-09" }));
    const span = Date.parse(params.get("to")!) - Date.parse(params.get("from")!);
    expect(span).toBe(24 * 60 * 60 * 1000 - 1);
  });
});
