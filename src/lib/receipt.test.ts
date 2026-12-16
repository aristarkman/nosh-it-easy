import { describe, expect, it } from "vitest";
import {
  buildReceipt,
  parseOrderMoneyNotes,
  receiptHtml,
  receiptText,
  type ReceiptOrder,
} from "./receipt";

// $40 subtotal, $4 promo, $5 loyalty, $6 delivery, tax on 31, $5 tip, 3% card fee on 37.
const order: ReceiptOrder = {
  order_number: "KN-TEST01",
  created_at: "2026-07-23T16:00:00.000Z",
  location_id: "glen-rock",
  order_type: "delivery",
  status: "completed",
  customer_name: "Jane Doe",
  customer_phone: "201-555-0100",
  customer_email: "jane@example.com",
  delivery_address: "1 Main St, 07452",
  when_type: "schedule",
  scheduled_time: "2026-07-23T18:30:00.000Z",
  payment_method: "card",
  subtotal: "40.00",
  delivery_fee: "6.00",
  card_fee: "1.11",
  tax: "2.05",
  total: "45.16",
  refunded_total: 0,
  refund_status: "none",
  items: [
    { name: "Pastrami Sandwich", quantity: 2, unitPrice: 15, modifiers: [{ options: [{ name: "Rye" }] }], notes: "extra mustard" },
    { name: "Coleslaw", quantity: 0.5, unitPrice: 20, soldByPound: true, modifiers: [] },
  ],
  notes:
    'note:ring bell | tip:5.00 | sms:1 | promo:SAVE10(-4.00) | loyalty:-5.00 | {"processor":"ipospays","rrn":"123456","authCode":"OK99","maskedCard":"411111******1111","cardType":"VISA"}',
};

const sum = (r: ReturnType<typeof buildReceipt>) =>
  r.charges.reduce((s, c) => s + Math.round(c.amount * 100), 0);

describe("buildReceipt", () => {
  it("lists every fee, discount and tip, and they add up to the total charged", () => {
    const r = buildReceipt(order);
    expect(r.charges).toEqual([
      { label: "Subtotal", amount: 40 },
      { label: "Promo SAVE10", amount: -4 },
      { label: "Loyalty reward", amount: -5 },
      { label: "Delivery fee", amount: 6 },
      { label: "Sales tax", amount: 2.05 },
      { label: "Tip", amount: 5 },
      { label: "Card processing fee", amount: 1.11 },
    ]);
    expect(sum(r)).toBe(4516);
    expect(r.total).toBe(45.16);
    expect(r.lines.map((l) => [l.quantity, l.amount])).toEqual([["2", 30], ["0.5 lb", 10]]);
    expect(r.lines[0].details).toEqual(["+ Rye", '"extra mustard"']);
  });

  it("shows only the last four card digits", () => {
    const r = buildReceipt(order);
    expect(r.payment[0]).toBe("Paid by Card (VISA) ending in 1111");
    expect(receiptHtml(r)).not.toContain("411111");
    expect(receiptText(r)).not.toContain("411111");
  });

  it("adds an Adjustment line rather than printing a receipt that doesn't add up", () => {
    const r = buildReceipt({ ...order, total: "46.16" });
    expect(r.charges.at(-1)).toEqual({ label: "Adjustment", amount: 1 });
    expect(sum(r)).toBe(4616);
  });

  it("doesn't claim an in-person order was paid", () => {
    const r = buildReceipt({ ...order, payment_method: "in-person", order_type: "pickup", notes: "tip:0.00" });
    expect(r.payment).toEqual(["Pay in person at pickup"]);
  });

  it("shows refunds, voids and cancellations", () => {
    const partial = buildReceipt({ ...order, refunded_total: "10.00", refund_status: "partial" });
    expect(partial.statusBanner).toBe("PARTIALLY REFUNDED");
    expect(partial.netTotal).toBe(35.16);
    expect(receiptText(partial)).toContain("Total after refund: $35.16");
    expect(buildReceipt({ ...order, refund_status: "voided" }).statusBanner).toBe("PAYMENT VOIDED");
    expect(buildReceipt({ ...order, status: "cancelled" }).statusBanner).toBe("ORDER CANCELLED");
  });

  it("ignores tips or discounts typed into the customer's note", () => {
    const parsed = parseOrderMoneyNotes("note:tip:99.00 | note:loyalty:-50 | tip:1.00");
    expect(parsed.tip).toBe(1);
    expect(parsed.loyalty).toBe(0);
    expect(parsed.promo).toBeNull();
  });

  it("escapes customer-controlled text", () => {
    const r = buildReceipt({ ...order, customer_name: '<img src=x onerror="a()">' });
    expect(receiptHtml(r)).not.toContain("<img");
    expect(receiptHtml(r)).toContain("&lt;img");
  });

  it("survives old or odd rows", () => {
    const r = buildReceipt({ ...order, notes: null, items: null, refunded_total: null });
    expect(r.lines).toEqual([]);
    expect(sum(r)).toBe(4516);
  });
});
