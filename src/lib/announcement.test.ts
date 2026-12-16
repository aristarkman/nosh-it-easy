import { describe, expect, it } from "vitest";
import { DEFAULT_ANNOUNCEMENT, visibleAnnouncement } from "./announcement";

describe("visibleAnnouncement", () => {
  it("shows the saved text when switched on", () => {
    expect(visibleAnnouncement({ enabled: true, message: "  Closed Monday " }, false)).toBe("Closed Monday");
  });
  it("hides the bar when switched off or left blank", () => {
    expect(visibleAnnouncement({ enabled: false, message: "Hello" }, false)).toBeNull();
    expect(visibleAnnouncement({ enabled: true, message: "   " }, false)).toBeNull();
  });
  it("keeps the current message if the setting can't be read", () => {
    expect(visibleAnnouncement(null, true)).toBe(DEFAULT_ANNOUNCEMENT);
    expect(visibleAnnouncement(null, false)).toBe(DEFAULT_ANNOUNCEMENT);
  });
});
