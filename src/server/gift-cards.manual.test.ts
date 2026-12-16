import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueManualGiftCard } from "./gift-cards.server";

// Minimal stand-in for the database: stores rows and enforces the unique reference.
function fakeDb() {
  const rows: any[] = [];
  const alerts: any[] = [];
  const db = {
    from(table: string) {
      if (table === "system_alerts") return { insert: async (row: any) => void alerts.push(row) };
      return {
        insert: (row: any) => ({
          select: () => ({
            single: async () => {
              if (rows.some((r) => r.payment_reference === row.payment_reference))
                return { data: null, error: { code: "23505", message: "duplicate" } };
              rows.push({ id: String(rows.length + 1), ...row });
              return { data: { id: String(rows.length) }, error: null };
            },
          }),
        }),
        update: (patch: any) => ({
          eq: async (_: string, id: string) => void Object.assign(rows.find((r) => r.id === id), patch),
        }),
        select: () => ({
          eq: (col: string, value: string) => ({
            maybeSingle: async () => ({ data: rows.find((r) => r[col] === value) ?? null }),
          }),
        }),
      };
    },
  };
  return { db, rows, alerts };
}

const input = {
  requestId: "11111111-2222-3333-4444-555555555555",
  amountCents: 5000,
  paidBy: "cash" as const,
  callerName: "Caller",
  recipientName: "Friend",
  recipientEmail: "friend@example.com",
};
const issuer = { userId: "admin-1", email: "admin@example.com" };

describe("staff-issued gift cards", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const sent = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test");
    fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("creates a paid card, records who issued it, emails the recipient and the load notice", async () => {
    const { db, rows } = fakeDb();
    const res = await issueManualGiftCard(db, input, issuer);
    expect(res.ok && res.emailedTo).toEqual(["friend@example.com"]);
    expect(rows[0]).toMatchObject({ status: "paid", amount_cents: 5000, purchaser_email: "" });
    expect(rows[0].card_number).toMatch(/^8\d{9}$/);
    expect(rows[0].payment_meta).toMatchObject({ processor: "manual", method: "cash", issuedBy: "admin-1" });
    expect(sent().map((m) => m.to[0])).toEqual(["friend@example.com", "ari@koshernosh.com"]);
    expect(sent()[1].text).toContain("issued by staff (paid by: Cash)");
  });

  it("sends only the load notice when there is no email address", async () => {
    const { db } = fakeDb();
    const res = await issueManualGiftCard(db, { ...input, recipientEmail: "" }, issuer);
    expect(res.ok && res.emailedTo).toEqual([]);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].text).toContain("print it from the admin screen");
  });

  it("returns the first card when the same request is submitted twice", async () => {
    const { db, rows } = fakeDb();
    const first = await issueManualGiftCard(db, input, issuer);
    const again = await issueManualGiftCard(db, input, issuer);
    expect(rows).toHaveLength(1);
    expect(again.ok && again.alreadyCreated).toBe(true);
    expect(first.ok && again.ok && again.cardNumber === first.cardNumber).toBe(true);
    expect(sent()).toHaveLength(2);
  });

  it("raises an alert if the load notice can't be sent", async () => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: 403 }));
    const { db, alerts } = fakeDb();
    const res = await issueManualGiftCard(db, input, issuer);
    expect(res.ok && res.noticeError).toContain("403");
    expect(res.ok && res.emailError).toContain("403");
    expect(alerts).toHaveLength(1);
  });
});
