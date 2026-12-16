// Builds a customer receipt from a saved order row. Used by the admin
// preview/print and by the emailed copy, so both always show the same thing.
//
// Money columns on `orders` are subtotal, delivery_fee, card_fee, tax and
// total. Tip, promo, loyalty and card details live in the "|"-joined
// `orders.notes` string written at checkout.
import { formatQuantity } from "./price-display";

export type ReceiptOrder = {
  order_number: string;
  created_at: string;
  location_id: string;
  order_type: "pickup" | "delivery";
  status: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  delivery_address: string | null;
  when_type: string;
  scheduled_time: string | null;
  payment_method: string;
  subtotal: number | string;
  delivery_fee: number | string;
  card_fee: number | string;
  tax: number | string;
  total: number | string;
  refunded_total: number | string | null;
  refund_status: string | null;
  items: unknown;
  notes: string | null;
};

type Line = {
  quantity: string;
  name: string;
  details: string[];
  amount: number;
};

export type Receipt = {
  orderNumber: string;
  placedAt: string;
  storeName: string;
  storeAddress: string;
  storePhone: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  orderType: string;
  deliveryAddress: string | null;
  scheduledFor: string | null;
  lines: Line[];
  charges: { label: string; amount: number }[];
  total: number;
  refunded: number;
  netTotal: number;
  payment: string[];
  statusBanner: string | null;
};

const STORES: Record<string, { name: string; address: string; phone: string }> = {
  "glen-rock": {
    name: "Glen Rock",
    address: "894 Prospect St, Glen Rock, NJ 07452",
    phone: "(201) 445-1186",
  },
  cresskill: {
    name: "Cresskill",
    address: "172 Piermont Road, Cresskill, NJ 07626",
    phone: "(201) 331-0000",
  },
};

const cents = (n: number) => Math.round(n * 100);

export function money(n: number): string {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
}

export function parseOrderMoneyNotes(notes: string | null): {
  tip: number;
  promo: { code: string; amount: number } | null;
  loyalty: number;
  card: { type: string | null; last4: string | null; authCode: string | null; ref: string | null };
} {
  // Match whole segments only: customer free text is stored behind "note:" /
  // "giftmsg:" prefixes, so it can't pose as a tip or discount.
  const segments = (notes ?? "").split("|").map((s) => s.trim());
  const find = (re: RegExp) => {
    for (const s of segments) {
      const m = s.match(re);
      if (m) return m;
    }
    return null;
  };

  const tip = find(/^tip:(\d+(?:\.\d+)?)$/);
  const promo = find(/^promo:(.+)\(-(\d+(?:\.\d+)?)\)$/);
  const loyalty = find(/^loyalty:-(\d+(?:\.\d+)?)$/);

  let meta: Record<string, unknown> = {};
  const json = segments.find((s) => s.startsWith("{") && s.endsWith("}"));
  if (json) {
    try {
      meta = JSON.parse(json) as Record<string, unknown>;
    } catch {
      meta = {};
    }
  }
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
  const digits = text(meta.maskedCard).replace(/\D/g, "");

  return {
    tip: tip ? Number(tip[1]) : 0,
    promo: promo ? { code: promo[1], amount: Number(promo[2]) } : null,
    loyalty: loyalty ? Number(loyalty[1]) : 0,
    card: {
      type: text(meta.cardType) || null,
      // Only ever the last four, whatever the processor handed back.
      last4: digits.length >= 4 ? digits.slice(-4) : null,
      authCode: text(meta.authCode) || null,
      ref: text(meta.rrn) || text(meta.transactionId) || null,
    },
  };
}

type StoredItem = {
  name?: string;
  quantity?: number;
  unitPrice?: number;
  soldByPound?: boolean;
  notes?: string;
  modifiers?: { options?: { name?: string }[] }[];
};

export function buildReceipt(order: ReceiptOrder): Receipt {
  const { tip, promo, loyalty, card } = parseOrderMoneyNotes(order.notes);
  const store = STORES[order.location_id] ?? { name: order.location_id, address: "", phone: "" };

  const lines: Line[] = (Array.isArray(order.items) ? (order.items as StoredItem[]) : []).map(
    (item) => {
      const quantity = Number(item.quantity ?? 0);
      const details = (item.modifiers ?? []).flatMap((m) =>
        (m.options ?? []).map((o) => `+ ${o.name ?? ""}`),
      );
      if (item.notes) details.push(`"${item.notes}"`);
      return {
        quantity: formatQuantity(quantity, item.soldByPound),
        name: item.name ?? "Item",
        details,
        amount: cents(Number(item.unitPrice ?? 0) * quantity) / 100,
      };
    },
  );

  const subtotal = Number(order.subtotal);
  const deliveryFee = Number(order.delivery_fee ?? 0);
  const cardFee = Number(order.card_fee ?? 0);
  const tax = Number(order.tax);
  const total = Number(order.total);

  const charges: Receipt["charges"] = [{ label: "Subtotal", amount: subtotal }];
  if (promo && promo.amount) charges.push({ label: `Promo ${promo.code}`, amount: -promo.amount });
  if (loyalty) charges.push({ label: "Loyalty reward", amount: -loyalty });
  if (deliveryFee || order.order_type === "delivery") {
    charges.push({ label: "Delivery fee", amount: deliveryFee });
  }
  charges.push({ label: "Sales tax", amount: tax });
  if (tip) charges.push({ label: "Tip", amount: tip });
  if (cardFee) charges.push({ label: "Card processing fee", amount: cardFee });

  // The lines must always add up to what was actually charged.
  const diff = cents(total) - charges.reduce((sum, c) => sum + cents(c.amount), 0);
  if (diff !== 0) charges.push({ label: "Adjustment", amount: diff / 100 });

  const refunded = Number(order.refunded_total ?? 0);
  const voided = order.refund_status === "voided";

  const payment: string[] = [];
  if (order.payment_method === "in-person") {
    payment.push(`Pay in person at ${order.order_type === "delivery" ? "delivery" : "pickup"}`);
  } else {
    const method = order.payment_method === "googlepay" ? "Google Pay" : "Card";
    const brand = card.type ? ` (${card.type})` : "";
    const ending = card.last4 ? ` ending in ${card.last4}` : "";
    payment.push(`Paid by ${method}${brand}${ending}`);
    if (card.authCode) payment.push(`Approval code: ${card.authCode}`);
    if (card.ref) payment.push(`Transaction reference: ${card.ref}`);
  }

  let statusBanner: string | null = null;
  if (voided) statusBanner = "PAYMENT VOIDED";
  else if (order.refund_status === "full") statusBanner = "REFUNDED";
  else if (order.status === "cancelled") statusBanner = "ORDER CANCELLED";
  else if (refunded > 0) statusBanner = "PARTIALLY REFUNDED";

  return {
    orderNumber: order.order_number,
    placedAt: formatDateTime(order.created_at),
    storeName: store.name,
    storeAddress: store.address,
    storePhone: store.phone,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    customerEmail: order.customer_email,
    orderType: order.order_type === "delivery" ? "Delivery" : "Pickup",
    deliveryAddress: order.order_type === "delivery" ? order.delivery_address : null,
    scheduledFor:
      order.when_type === "schedule" && order.scheduled_time
        ? formatDateTime(order.scheduled_time)
        : null,
    lines,
    charges,
    total,
    refunded,
    netTotal: (cents(total) - cents(refunded)) / 100,
    payment,
    statusBanner,
  };
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function receiptSubject(r: Receipt): string {
  return `Your receipt from The Kosher Nosh, order #${r.orderNumber}`;
}

export function receiptHtml(r: Receipt): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:3px 0;${strong ? "font-weight:700;" : ""}">${esc(label)}</td>` +
    `<td style="padding:3px 0;text-align:right;white-space:nowrap;${strong ? "font-weight:700;" : ""}">${esc(value)}</td></tr>`;

  const info = [
    ["Order", `#${r.orderNumber}`],
    ["Placed", r.placedAt],
    ["Customer", r.customerName],
    ["Phone", r.customerPhone],
    ["Order type", r.orderType],
    ...(r.scheduledFor ? [["Scheduled for", r.scheduledFor]] : []),
    ...(r.deliveryAddress ? [["Deliver to", r.deliveryAddress]] : []),
  ]
    .map(([label, value]) => row(label, value))
    .join("");

  const items = r.lines
    .map(
      (l) =>
        `<tr><td style="padding:7px 0;border-bottom:1px solid #eee;">${esc(l.quantity)} &times; ${esc(l.name)}` +
        l.details.map((d) => `<div style="font-size:12px;color:#666;">${esc(d)}</div>`).join("") +
        `</td><td style="padding:7px 0;border-bottom:1px solid #eee;text-align:right;vertical-align:top;white-space:nowrap;">${money(l.amount)}</td></tr>`,
    )
    .join("");

  const totals =
    r.charges.map((c) => row(c.label, money(c.amount))).join("") +
    `<tr><td colspan="2" style="border-top:2px solid #1a1a1a;"></td></tr>` +
    row("Total", money(r.total), true) +
    (r.refunded > 0
      ? row("Refunded", money(-r.refunded)) + row("Total after refund", money(r.netTotal), true)
      : "");

  const table = (body: string) =>
    `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:18px;">${body}</table>`;

  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Receipt ${esc(r.orderNumber)}</title></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#1a1a1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:520px;margin:0 auto;">
  <div style="text-align:center;margin-bottom:18px;">
    <div style="font-size:22px;font-weight:800;">The Kosher Nosh</div>
    <div style="font-size:13px;color:#666;">${esc(r.storeName)} &middot; ${esc(r.storeAddress)}</div>
    <div style="font-size:13px;color:#666;">${esc(r.storePhone)}</div>
    <div style="font-size:16px;font-weight:700;margin-top:12px;">RECEIPT</div>
    ${r.statusBanner ? `<div style="margin-top:6px;font-size:14px;font-weight:700;color:#b91c1c;">${esc(r.statusBanner)}</div>` : ""}
  </div>
  ${table(info)}
  ${table(items)}
  ${table(totals)}
  <div style="font-size:13px;color:#444;line-height:1.6;">${r.payment.map((p) => esc(p)).join("<br>")}</div>
  <p style="font-size:13px;color:#666;margin-top:18px;text-align:center;">Thank you for your order.</p>
</div>
</body>
</html>`;
}

export function receiptText(r: Receipt): string {
  return [
    `The Kosher Nosh - ${r.storeName}`,
    r.storeAddress,
    r.storePhone,
    "",
    `RECEIPT for order #${r.orderNumber}`,
    ...(r.statusBanner ? [r.statusBanner] : []),
    `Placed: ${r.placedAt}`,
    `Customer: ${r.customerName}, ${r.customerPhone}`,
    `Order type: ${r.orderType}`,
    ...(r.scheduledFor ? [`Scheduled for: ${r.scheduledFor}`] : []),
    ...(r.deliveryAddress ? [`Deliver to: ${r.deliveryAddress}`] : []),
    "",
    ...r.lines.flatMap((l) => [
      `${l.quantity} x ${l.name}  ${money(l.amount)}`,
      ...l.details.map((d) => `    ${d}`),
    ]),
    "",
    ...r.charges.map((c) => `${c.label}: ${money(c.amount)}`),
    `Total: ${money(r.total)}`,
    ...(r.refunded > 0
      ? [`Refunded: ${money(-r.refunded)}`, `Total after refund: ${money(r.netTotal)}`]
      : []),
    "",
    ...r.payment,
    "",
    "Thank you for your order.",
  ].join("\n");
}
