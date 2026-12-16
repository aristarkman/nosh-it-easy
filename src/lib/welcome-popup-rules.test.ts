import { describe, expect, it } from "vitest";
import { isOnGiftCardSection } from "./welcome-popup-rules";

const view = { hash: "", scrollY: 0, viewportHeight: 800, sectionTop: 900 };

describe("isOnGiftCardSection", () => {
  it("is true after clicking the gift card tile", () => {
    expect(isOnGiftCardSection({ ...view, hash: "#gift-cards" })).toBe(true);
  });
  it("is true after scrolling down to the section", () => {
    expect(isOnGiftCardSection({ ...view, scrollY: 600, sectionTop: 120 })).toBe(true);
  });
  it("is false at the top of the home page, even on a very tall screen", () => {
    expect(isOnGiftCardSection(view)).toBe(false);
    expect(isOnGiftCardSection({ ...view, viewportHeight: 2000, sectionTop: 700 })).toBe(false);
  });
  it("is false on pages without the section", () => {
    expect(isOnGiftCardSection({ ...view, scrollY: 600, sectionTop: null })).toBe(false);
  });
});
