// Server-only gift card helpers. Do NOT import from client code.
import { randomBytes, randomInt } from "node:crypto";
import { code128Widths } from "@/lib/code128";
import {
  GIFT_CARD_SITE_LABEL,
  GIFT_CARD_TERMS,
  MANUAL_PAYMENT_METHODS,
  type ManualPaymentMethod,
  formatCardNumber,
  formatCents,
  type GiftCardSite,
} from "@/lib/gift-cards";

const FROM_ADDRESS = "The Kosher Nosh <orders@takeout.koshernosh.com>";
const SITE_URL = "https://takeout.koshernosh.com";
const GOLD = "#C9A24B";

/** 10 digits starting with 8, chosen with a cryptographic RNG. */
export function generateCardNumber(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
}

export function generateViewToken(): string {
  return randomBytes(32).toString("base64url");
}

export function generatePaymentReference(): string {
  return `GC-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export function giftCardUrl(viewToken: string): string {
  return `${SITE_URL}/gift-card/${viewToken}`;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Email clients strip SVG, so the barcode is drawn as table cells. It scans
// from a phone screen; the linked page has the print-quality version.
function barcodeTable(cardNumber: string): string {
  const cells = code128Widths(cardNumber)
    .map(
      (w, i) =>
        `<td width="${w * 2}" height="70" style="width:${w * 2}px;height:70px;padding:0;font-size:0;line-height:0;background:${i % 2 === 0 ? "#000000" : "#ffffff"};">&nbsp;</td>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="border-collapse:collapse;background:#ffffff;"><tr>${cells}</tr></table>`;
}

export type GiftCardEmailRow = {
  card_number: string;
  view_token: string;
  amount_cents: number;
  source_site: string;
  purchaser_name: string;
  purchaser_email: string;
  purchaser_phone: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  gift_message: string | null;
  payment_reference: string;
  payment_meta?: unknown;
};

function manualMethodLabel(meta: unknown): string | null {
  const m = meta as { processor?: string; method?: string } | null | undefined;
  if (m?.processor !== "manual") return null;
  return MANUAL_PAYMENT_METHODS[m.method as ManualPaymentMethod] ?? "Other";
}

function cardEmailHtml(card: GiftCardEmailRow, intro: string): string {
  const url = giftCardUrl(card.view_token);
  const message = card.gift_message
    ? `<p style="margin:20px 0 0;padding:16px;border-left:3px solid ${GOLD};background:#faf7f0;font-style:italic;color:#333;">${esc(card.gift_message).replace(/\n/g, "<br>")}<span style="display:block;margin-top:8px;font-style:normal;font-weight:700;">From ${esc(card.purchaser_name)}</span></p>`
    : "";
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f4f5;">
    <table role="presentation" width="100%" style="background:#f4f4f5;padding:32px 16px;">
      <tr><td align="center">
        <table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
          <tr><td bgcolor="#ffffff" style="background:#ffffff;padding:24px 32px 18px;text-align:center;">
            <img src="${SITE_URL}/gift-card-email-logo.png" width="360" alt="The Famous Kosher Nosh" style="display:block;width:100%;max-width:360px;height:auto;margin:0 auto;border:0;">
          </td></tr>
          <tr><td style="background:#000000;padding:28px 32px;text-align:center;">
            <div style="color:${GOLD};font-size:26px;font-weight:700;letter-spacing:4px;">GIFT CARD</div>
            <div style="color:#ffffff;font-size:40px;font-weight:800;margin-top:10px;">${formatCents(card.amount_cents)}</div>
          </td></tr>
          <tr><td style="padding:28px 32px;">
            <p style="font-size:15px;line-height:1.6;color:#1a1a1a;margin:0;">${intro}</p>
            ${message}
            <div style="margin:28px 0 8px;padding:20px 8px;border:1px solid #e5e5e5;border-radius:12px;text-align:center;">
              ${barcodeTable(card.card_number)}
              <div style="font-family:'Courier New',monospace;font-size:24px;font-weight:700;letter-spacing:2px;color:#000;margin-top:10px;">${card.card_number}</div>
            </div>
            <table role="presentation" align="center" style="margin:24px auto 4px;">
              <tr><td style="border-radius:999px;background:#000000;">
                <a href="${esc(url)}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">View &amp; print your card</a>
              </td></tr>
            </table>
            <p style="font-size:13px;line-height:1.6;color:#555;margin:20px 0 0;">
              To redeem, show this email or the printed card at the register in Glen Rock (201.445.1186)
              or Cresskill (201.331.0000). Treat this email like cash — anyone with the card number can spend it.
            </p>
          </td></tr>
          <tr><td style="padding:20px 32px;background:#fafafa;">
            <p style="font-size:11px;color:#999;line-height:1.6;margin:0;">${GIFT_CARD_TERMS.map(esc).join("<br>")}</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function cardEmailText(card: GiftCardEmailRow, intro: string): string {
  return [
    intro.replace(/<[^>]+>/g, ""),
    card.gift_message ? `\n"${card.gift_message}"\nFrom ${card.purchaser_name}` : "",
    `\nThe Kosher Nosh gift card: ${formatCents(card.amount_cents)}`,
    `Card number: ${formatCardNumber(card.card_number)}`,
    `View & print: ${giftCardUrl(card.view_token)}`,
    "\nShow this email or the printed card at the register. Treat it like cash.",
    `\n${GIFT_CARD_TERMS.join("\n")}`,
  ].join("\n");
}

async function resendSend(payload: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<void> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  const body = JSON.stringify({
    from: FROM_ADDRESS,
    to: [payload.to],
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
    ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
  });
  // A card's emails go out back to back, which can trip Resend's per-second
  // limit. A 429 means nothing was sent, so it is safe to wait and retry.
  let res!: Response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status !== 429 || attempt === 3) break;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1100));
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Resend error [${res.status}]: ${data?.message ?? "send failed"}`);
  }
}

/**
 * Emails the card to the recipient (when one was given) and to the purchaser.
 * Throws if any customer email fails so the caller can record it for a resend.
 */
export async function sendGiftCardEmails(card: GiftCardEmailRow): Promise<void> {
  const amount = formatCents(card.amount_cents);
  const from = esc(card.purchaser_name);
  const errors: string[] = [];
  // Sent even if it matches the buyer's address, so "email it to someone"
  // can be previewed by sending it to yourself.
  const recipientEmail = card.recipient_email || null;

  if (recipientEmail) {
    const hello = card.recipient_name ? `Hi ${esc(card.recipient_name)}, ` : "";
    const intro = `${hello}<strong>${from}</strong> sent you a ${amount} gift card to The Kosher Nosh.`;
    try {
      await resendSend({
        to: recipientEmail,
        subject: `${card.purchaser_name} sent you a ${amount} Kosher Nosh gift card`,
        html: cardEmailHtml(card, intro),
        text: cardEmailText(card, intro),
      });
    } catch (e) {
      errors.push(`recipient: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const intro = recipientEmail
    ? `Thank you, ${from}! Your ${amount} gift card was emailed to ${esc(card.recipient_name || recipientEmail)} (${esc(recipientEmail)}). A copy is below for your records. Payment reference: ${esc(card.payment_reference)}.`
    : `Thank you, ${from}! Here is your ${amount} gift card. Print it or forward this email to the person you're treating. Payment reference: ${esc(card.payment_reference)}.`;
  // Staff-issued cards may have no buyer email (phone callers).
  if (card.purchaser_email) {
    try {
      await resendSend({
        to: card.purchaser_email,
        subject: `Your ${amount} Kosher Nosh gift card`,
        html: cardEmailHtml(card, intro),
        text: cardEmailText(card, intro),
      });
    } catch (e) {
      errors.push(`purchaser: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (errors.length) throw new Error(errors.join("; "));
}

/** Tells staff a new card must be loaded in Biyo before it can be spent. */
export async function sendGiftCardStaffNotice(card: GiftCardEmailRow): Promise<void> {
  const to = process.env["GIFT_CARD_NOTIFY_EMAIL"] ?? "ari@koshernosh.com";
  const amount = formatCents(card.amount_cents);
  const site = GIFT_CARD_SITE_LABEL[card.source_site as GiftCardSite] ?? card.source_site;
  const manual = manualMethodLabel(card.payment_meta);
  const emailed = !!(card.recipient_email || card.purchaser_email);
  const lines = [
    manual
      ? `A ${amount} gift card was just issued by staff (paid by: ${manual}).`
      : `A ${amount} gift card was just sold online (${site}).`,
    "",
    `Card number: ${card.card_number}`,
    `Amount to load: ${amount}`,
    `Purchaser: ${card.purchaser_name}${card.purchaser_email ? ` <${card.purchaser_email}>` : ""}${card.purchaser_phone ? ` ${card.purchaser_phone}` : ""}`,
    `Payment reference: ${card.payment_reference}`,
    "",
    "ACTION: In Biyo, open Gift Cards, enter the card number above, choose Add Funds,",
    `and load ${amount}. Then mark it loaded at ${SITE_URL}/admin/gift-cards`,
    "",
    emailed
      ? "The customer already has the card. It will not scan at the register until it is loaded."
      : "Not emailed: print it from the admin screen. It will not scan at the register until it is loaded.",
  ];
  await resendSend({
    to,
    subject: `Load in Biyo: ${amount} gift card ${card.card_number}`,
    html: `<pre style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;white-space:pre-wrap;">${esc(lines.join("\n"))}</pre>`,
    text: lines.join("\n"),
  });
}

export type ManualGiftCardInput = {
  requestId: string;
  amountCents: number;
  paidBy: ManualPaymentMethod;
  paymentNote?: string | null;
  callerName: string;
  callerEmail?: string | null;
  callerPhone?: string | null;
  recipientName?: string | null;
  recipientEmail?: string | null;
  giftMessage?: string | null;
};

/**
 * Creates an already-paid card for a caller, emails whoever has an address and
 * sends the load-in-Biyo notice. Nothing is charged here. requestId makes a
 * repeated submit return the first card instead of creating a second one.
 */
export async function issueManualGiftCard(
  db: any,
  input: ManualGiftCardInput,
  issuer: { userId: string; email: string | null },
) {
  const reference = `GC-M-${input.requestId.replace(/-/g, "").slice(0, 20).toUpperCase()}`;
  const card: GiftCardEmailRow = {
    card_number: "",
    view_token: "",
    amount_cents: input.amountCents,
    source_site: "takeout",
    purchaser_name: input.callerName,
    purchaser_email: input.callerEmail || "",
    purchaser_phone: input.callerPhone || null,
    recipient_name: input.recipientName || null,
    recipient_email: input.recipientEmail || null,
    gift_message: input.giftMessage || null,
    payment_reference: reference,
    payment_meta: {
      processor: "manual",
      method: input.paidBy,
      note: input.paymentNote || null,
      issuedBy: issuer.userId,
      issuedByEmail: issuer.email,
    },
  };

  let id: string | null = null;
  for (let attempt = 0; attempt < 5 && !id; attempt++) {
    card.card_number = generateCardNumber();
    card.view_token = generateViewToken();
    const { data, error } = await db
      .from("gift_cards")
      .insert({ ...card, status: "paid", paid_at: new Date().toISOString() })
      .select("id")
      .single();
    if (data) {
      id = data.id;
      break;
    }
    if (error?.code !== "23505") return { ok: false as const, error: error?.message ?? "Could not create the card." };
    const { data: existing } = await db
      .from("gift_cards")
      .select("card_number, view_token")
      .eq("payment_reference", reference)
      .maybeSingle();
    if (existing) {
      return {
        ok: true as const,
        alreadyCreated: true,
        cardNumber: existing.card_number as string,
        viewToken: existing.view_token as string,
        emailedTo: [] as string[],
        emailError: null,
        noticeError: null,
      };
    }
  }
  if (!id) return { ok: false as const, error: "Could not create the card. Please try again." };

  const addresses = [card.recipient_email, card.purchaser_email].filter((a): a is string => !!a);
  let emailError: string | null = null;
  if (addresses.length) {
    try {
      await sendGiftCardEmails(card);
      await db.from("gift_cards").update({ emailed_at: new Date().toISOString() }).eq("id", id);
    } catch (e) {
      emailError = e instanceof Error ? e.message : String(e);
      await db.from("gift_cards").update({ email_error: emailError }).eq("id", id);
    }
  }
  let noticeError: string | null = null;
  try {
    await sendGiftCardStaffNotice(card);
  } catch (e) {
    noticeError = e instanceof Error ? e.message : String(e);
    await db.from("system_alerts").insert({
      kind: "gift_card_notice_failed",
      message: `A gift card was issued but the "Load in Biyo" email failed (${reference}). Load it from Admin → Gift cards. ${noticeError}`,
      details: { giftCardId: id, amountCents: input.amountCents },
    });
  }
  return {
    ok: true as const,
    alreadyCreated: false,
    cardNumber: card.card_number,
    viewToken: card.view_token,
    emailedTo: emailError ? [] : addresses,
    emailError,
    noticeError,
  };
}
