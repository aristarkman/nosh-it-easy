import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  GIFT_CARD_MAX_CENTS,
  GIFT_CARD_MIN_CENTS,
  GIFT_CARD_SITES,
  MANUAL_PAYMENT_METHODS,
  type ManualPaymentMethod,
} from "@/lib/gift-cards";

// Gift cards are issued entirely on the server: the browser sends a one-time
// payment token and the purchase details, and never chooses the card number,
// the amount charged vs. loaded, or the paid status.

const EMAIL_COLUMNS =
  "card_number, view_token, amount_cents, source_site, purchaser_name, purchaser_email, purchaser_phone, recipient_name, recipient_email, gift_message, payment_reference, payment_meta";

const PurchaseSchema = z.object({
  paymentTokenId: z.string().min(8).max(500),
  amountCents: z.number().int().min(GIFT_CARD_MIN_CENTS).max(GIFT_CARD_MAX_CENTS),
  sourceSite: z.enum(GIFT_CARD_SITES).default("takeout"),
  purchaserName: z.string().trim().min(1).max(80),
  purchaserEmail: z.string().trim().toLowerCase().email().max(200),
  purchaserPhone: z.string().trim().max(32).optional().nullable(),
  recipientName: z.string().trim().max(80).optional().nullable(),
  recipientEmail: z.string().trim().toLowerCase().email().max(200).optional().nullable(),
  giftMessage: z.string().trim().max(300).optional().nullable(),
});

export const purchaseGiftCard = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => PurchaseSchema.parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const gc = await import("@/server/gift-cards.server");
    const { iposCharge } = await import("@/server/ipospays.server");

    // Gift card forms attract stolen-card testing. If declines pile up, pause
    // sales briefly rather than keep feeding attempts to the processor.
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    const { count: recentDeclines } = await supabaseAdmin
      .from("gift_cards")
      .select("id", { count: "exact", head: true })
      .eq("status", "payment_failed")
      .gte("created_at", since);
    if ((recentDeclines ?? 0) >= 12) {
      await supabaseAdmin.from("system_alerts").insert({
        kind: "payment_failed",
        message: `Gift card sales paused: ${recentDeclines} declined attempts in 15 minutes (possible card testing).`,
      });
      return {
        ok: false as const,
        message: "Gift card purchases are briefly unavailable. Please try again in a few minutes.",
      };
    }

    // Reserve a unique number before charging so a paid card always has one.
    let row: { id: string; card_number: string; view_token: string } | null = null;
    const paymentReference = gc.generatePaymentReference();
    for (let attempt = 0; attempt < 5 && !row; attempt++) {
      const { data: inserted, error } = await supabaseAdmin
        .from("gift_cards")
        .insert({
          card_number: gc.generateCardNumber(),
          view_token: gc.generateViewToken(),
          amount_cents: data.amountCents,
          source_site: data.sourceSite,
          purchaser_name: data.purchaserName,
          purchaser_email: data.purchaserEmail,
          purchaser_phone: data.purchaserPhone || null,
          recipient_name: data.recipientName || null,
          recipient_email: data.recipientEmail || null,
          gift_message: data.giftMessage || null,
          payment_reference: paymentReference,
        })
        .select("id, card_number, view_token")
        .single();
      if (inserted) row = inserted;
      // 23505 = the random number collided with an existing card; draw again.
      else if (error?.code !== "23505") {
        console.error("gift card insert failed:", error?.message);
        break;
      }
    }
    if (!row) {
      return { ok: false as const, message: "Could not start the purchase. You were not charged." };
    }

    let charge: Awaited<ReturnType<typeof iposCharge>>;
    try {
      charge = await iposCharge({
        paymentTokenId: data.paymentTokenId,
        amountCents: data.amountCents,
        referenceId: paymentReference,
        invoiceNumber: paymentReference,
      });
    } catch (e) {
      // Outcome unknown (network error mid-charge). Leave it pending and
      // alert staff instead of telling the customer to pay again blindly.
      const message = e instanceof Error ? e.message : String(e);
      await supabaseAdmin.from("system_alerts").insert({
        kind: "payment_failed",
        message: `Gift card charge outcome unknown for ${paymentReference}: ${message}. Check iPOSpays before the customer retries.`,
        details: { giftCardId: row.id, amountCents: data.amountCents } as never,
      });
      return {
        ok: false as const,
        message:
          "We couldn't confirm the payment. Please call us before trying again so you aren't charged twice.",
      };
    }

    if (!charge.ok) {
      await supabaseAdmin
        .from("gift_cards")
        .update({ status: "payment_failed", payment_meta: { message: charge.message } as never })
        .eq("id", row.id);
      return { ok: false as const, message: charge.message || "Payment was declined." };
    }

    const { ok: _ok, ...paymentMeta } = charge;
    const { error: paidError } = await supabaseAdmin
      .from("gift_cards")
      .update({
        status: "paid",
        paid_at: new Date().toISOString(),
        payment_meta: { processor: "ipospays", ...paymentMeta } as never,
      })
      .eq("id", row.id);
    if (paidError) {
      await supabaseAdmin.from("system_alerts").insert({
        kind: "order_save_failed",
        message: `Gift card ${paymentReference} was CHARGED but could not be marked paid: ${paidError.message}`,
        details: { giftCardId: row.id, amountCents: data.amountCents } as never,
      });
      return {
        ok: false as const,
        message: `Your card was charged but we hit an error issuing the gift card. Please contact us with reference ${paymentReference}.`,
      };
    }

    const card = {
      card_number: row.card_number,
      view_token: row.view_token,
      amount_cents: data.amountCents,
      source_site: data.sourceSite,
      purchaser_name: data.purchaserName,
      purchaser_email: data.purchaserEmail,
      purchaser_phone: data.purchaserPhone || null,
      recipient_name: data.recipientName || null,
      recipient_email: data.recipientEmail || null,
      gift_message: data.giftMessage || null,
      payment_reference: paymentReference,
    };

    // Email problems never undo a paid card: the buyer lands on the printable
    // page either way and staff can resend from the admin screen.
    try {
      await gc.sendGiftCardEmails(card);
      await supabaseAdmin
        .from("gift_cards")
        .update({ emailed_at: new Date().toISOString(), email_error: null })
        .eq("id", row.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("gift card email failed:", message);
      await supabaseAdmin.from("gift_cards").update({ email_error: message }).eq("id", row.id);
    }
    try {
      await gc.sendGiftCardStaffNotice(card);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("gift card staff notice failed:", message);
      // Don't let a sold card go unnoticed: the card won't scan until loaded.
      await supabaseAdmin.from("system_alerts").insert({
        kind: "gift_card_notice_failed",
        message: `A gift card was sold but the "Load in Biyo" email failed (${paymentReference}). Load it from Admin → Gift cards. ${message}`,
        details: { giftCardId: row.id, amountCents: data.amountCents } as never,
      });
    }

    return { ok: true as const, viewToken: row.view_token };
  });

export const getGiftCard = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ token: z.string().min(20).max(100) }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: card } = await supabaseAdmin
      .from("gift_cards")
      .select(
        "card_number, amount_cents, status, purchaser_name, recipient_name, gift_message, paid_at",
      )
      .eq("view_token", data.token)
      .in("status", ["paid", "void"])
      .maybeSingle();
    if (!card) return { ok: false as const };
    if (card.status === "void") return { ok: true as const, voided: true as const };
    return {
      ok: true as const,
      voided: false as const,
      cardNumber: card.card_number,
      amountCents: card.amount_cents,
      purchaserName: card.purchaser_name,
      recipientName: card.recipient_name,
      giftMessage: card.gift_message,
      paidAt: card.paid_at,
    };
  });

// ---------- Admin ----------

const AdminSchema = z.object({ accessToken: z.string().min(1) });
const AdminCardSchema = AdminSchema.extend({ id: z.string().uuid() });

export const listGiftCards = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => AdminSchema.parse(input))
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { data: cards, error } = await admin.supabaseAdmin
      .from("gift_cards")
      .select(
        "view_token, payment_meta, id, card_number, amount_cents, status, source_site, purchaser_name, purchaser_email, purchaser_phone, recipient_name, recipient_email, payment_reference, paid_at, emailed_at, email_error, biyo_loaded_at, voided_at, void_reason, created_at",
      )
      .in("status", ["paid", "void"])
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return { ok: false as const, error: error.message };
    return {
      ok: true as const,
      cards: (cards ?? []).map(({ payment_meta, ...card }) => {
        const meta = payment_meta as { processor?: string; method?: string; issuedByEmail?: string } | null;
        const manual = meta?.processor === "manual";
        return {
          ...card,
          manual_method: manual ? (meta?.method ?? null) : null,
          issued_by: manual ? (meta?.issuedByEmail ?? null) : null,
        };
      }),
    };
  });

export const setGiftCardBiyoLoaded = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => AdminCardSchema.extend({ loaded: z.boolean() }).parse(input))
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { error } = await admin.supabaseAdmin
      .from("gift_cards")
      .update({
        biyo_loaded_at: data.loaded ? new Date().toISOString() : null,
        biyo_loaded_by: data.loaded ? admin.userId : null,
      })
      .eq("id", data.id)
      .eq("status", "paid");
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  });

export const resendGiftCardEmail = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => AdminCardSchema.parse(input))
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { data: card } = await admin.supabaseAdmin
      .from("gift_cards")
      .select(EMAIL_COLUMNS)
      .eq("id", data.id)
      .eq("status", "paid")
      .maybeSingle();
    if (!card) return { ok: false as const, error: "Card not found or not active" };
    if (!card.recipient_email && !card.purchaser_email) {
      return { ok: false as const, error: "This card has no email address. Use Open / print instead." };
    }
    const { sendGiftCardEmails } = await import("@/server/gift-cards.server");
    try {
      await sendGiftCardEmails(card);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await admin.supabaseAdmin
        .from("gift_cards")
        .update({ email_error: message })
        .eq("id", data.id);
      return { ok: false as const, error: message };
    }
    await admin.supabaseAdmin
      .from("gift_cards")
      .update({ emailed_at: new Date().toISOString(), email_error: null })
      .eq("id", data.id);
    return { ok: true as const };
  });

export const sendGiftCardLoadNotice = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => AdminCardSchema.parse(input))
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { data: card } = await admin.supabaseAdmin
      .from("gift_cards")
      .select(EMAIL_COLUMNS)
      .eq("id", data.id)
      .eq("status", "paid")
      .maybeSingle();
    if (!card) return { ok: false as const, error: "Card not found or not active" };
    const { sendGiftCardStaffNotice } = await import("@/server/gift-cards.server");
    try {
      await sendGiftCardStaffNotice(card);
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
    return { ok: true as const };
  });

const optionalEmail = z.union([z.literal(""), z.string().trim().toLowerCase().email().max(200)]).optional();

const ManualCardSchema = AdminSchema.extend({
  requestId: z.string().uuid(),
  amountCents: z.number().int().min(GIFT_CARD_MIN_CENTS).max(GIFT_CARD_MAX_CENTS),
  paidBy: z.enum(Object.keys(MANUAL_PAYMENT_METHODS) as [ManualPaymentMethod, ...ManualPaymentMethod[]]),
  paymentNote: z.string().trim().max(100).optional(),
  callerName: z.string().trim().min(1).max(80),
  callerEmail: optionalEmail,
  callerPhone: z.string().trim().max(32).optional(),
  recipientName: z.string().trim().max(80).optional(),
  recipientEmail: optionalEmail,
  giftMessage: z.string().trim().max(300).optional(),
});

// Admin only: creates a spendable card without charging online, for payments
// already taken by phone, at the counter, or given away.
export const sendGiftCardForCaller = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => ManualCardSchema.parse(input))
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { data: user } = await admin.supabaseAdmin.auth.getUser(data.accessToken);
    const { issueManualGiftCard } = await import("@/server/gift-cards.server");
    const { accessToken: _token, ...input } = data;
    return issueManualGiftCard(admin.supabaseAdmin, input, {
      userId: admin.userId,
      email: user?.user?.email ?? null,
    });
  });

// Voiding only disables the printable page and flags the card here. It does
// not refund the payment or remove a balance already loaded in Biyo.
export const voidGiftCard = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    AdminCardSchema.extend({ reason: z.string().trim().min(1).max(200) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };
    const { error } = await admin.supabaseAdmin
      .from("gift_cards")
      .update({ status: "void", voided_at: new Date().toISOString(), void_reason: data.reason })
      .eq("id", data.id)
      .eq("status", "paid");
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  });
