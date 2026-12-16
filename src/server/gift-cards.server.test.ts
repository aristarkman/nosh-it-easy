import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendGiftCardStaffNotice } from "./gift-cards.server";

const card = {
  card_number: "8000000001",
  view_token: "t".repeat(32),
  amount_cents: 100,
  source_site: "takeout",
  purchaser_name: "Test",
  purchaser_email: "test@example.com",
  purchaser_phone: null,
  recipient_name: null,
  recipient_email: null,
  gift_message: null,
  payment_reference: "GC-TEST",
};

const reply = (status: number) => new Response(JSON.stringify({ message: "nope" }), { status });

describe("load-in-Biyo notice", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test");
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("retries when rate limited, then succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(429)).mockResolvedValueOnce(reply(200));
    vi.stubGlobal("fetch", fetchMock);
    const done = sendGiftCardStaffNotice(card);
    await vi.runAllTimersAsync();
    await done;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const sent = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(sent.to).toEqual(["ari@koshernosh.com"]);
    expect(sent.subject).toBe("Load in Biyo: $1 gift card 8000000001");
  });

  it("reports the failure after three rate limits, and doesn't retry other errors", async () => {
    const limited = vi.fn().mockImplementation(async () => reply(429));
    vi.stubGlobal("fetch", limited);
    const failed = expect(sendGiftCardStaffNotice(card)).rejects.toThrow("[429]");
    await vi.runAllTimersAsync();
    await failed;
    expect(limited).toHaveBeenCalledTimes(3);

    const rejected = vi.fn().mockImplementation(async () => reply(403));
    vi.stubGlobal("fetch", rejected);
    await expect(sendGiftCardStaffNotice(card)).rejects.toThrow("[403]");
    expect(rejected).toHaveBeenCalledTimes(1);
  });
});
