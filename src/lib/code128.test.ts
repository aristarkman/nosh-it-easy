import { describe, expect, it } from "vitest";
import { code128Widths } from "./code128";

describe("code128Widths", () => {
  it("reproduces the bars on our printed card 6100000000", () => {
    // Measured from the artwork of an existing store gift card.
    expect(code128Widths("6100000000").join("")).toBe(
      "211232" + "221411" + "212222" + "212222" + "212222" + "212222" + "111224" + "2331112",
    );
  });

  it("is 90 modules wide for a 10-digit card", () => {
    expect(code128Widths("8274619305").reduce((a, b) => a + b, 0)).toBe(90);
  });

  it("rejects anything that is not an even run of digits", () => {
    expect(() => code128Widths("800000000")).toThrow();
    expect(() => code128Widths("80000000A0")).toThrow();
  });
});
