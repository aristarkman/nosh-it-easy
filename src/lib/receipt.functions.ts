import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { buildReceipt, receiptHtml, receiptSubject, receiptText, type ReceiptOrder } from "./receipt";

const FROM_ADDRESS = "The Kosher Nosh <orders@takeout.koshernosh.com>";

// Admin only. The browser sends just the order id and address; the receipt is
// built here from the saved order, so its contents can't be altered in transit.
export const emailReceipt = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        accessToken: z.string().min(1),
        orderId: z.string().uuid(),
        to: z.string().trim().email().max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { requireAdminByToken } = await import("@/server/admin-guard.server");
    const admin = await requireAdminByToken(data.accessToken);
    if (!admin.ok) return { ok: false as const, error: admin.error };

    const { data: order, error } = await admin.supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", data.orderId)
      .maybeSingle();
    if (error || !order) return { ok: false as const, error: error?.message ?? "Order not found" };

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { ok: false as const, error: "Email is not configured (RESEND_API_KEY)." };

    const receipt = buildReceipt(order as unknown as ReceiptOrder);
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: [data.to],
        subject: receiptSubject(receipt),
        html: receiptHtml(receipt),
        text: receiptText(receipt),
      }),
    });
    if (!res.ok) {
      console.error("emailReceipt: Resend error", res.status, await res.text().catch(() => ""));
      return { ok: false as const, error: `The email service rejected the send (${res.status}).` };
    }
    return { ok: true as const };
  });
