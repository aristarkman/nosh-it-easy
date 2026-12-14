import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const env = () => (process.env.IPOSPAYS_ENV ?? "sandbox").toLowerCase();
const isLive = () => env() === "live" || env() === "production";

const FTD_SCRIPT = () =>
  isLive()
    ? "https://payment.ipospays.com/ftd/v1/freedomtodesign.js"
    : "https://payment.ipospays.tech/ftd/v1/freedomtodesign.js";

const GPAY_SCRIPT = () =>
  isLive()
    ? "https://payment.ipospays.com/ftd/v1/gpay.js"
    : "https://payment.ipospays.tech/ftd/v1/gpay.js";

export const getFtdConfig = createServerFn({ method: "GET" }).handler(async () => {
  const authToken = process.env.IPOSPAYS_API_KEY;
  const tpn = process.env.IPOSPAYS_TERMINAL_ID;
  if (!authToken || !tpn) throw new Error("iPOSpays credentials are not configured");
  console.log("iPOSpays FTD config", {
    tpn,
    tokenLength: authToken.length,
    tokenMasked:
      authToken.length > 8
        ? `${authToken.slice(0, 4)}…${authToken.slice(-4)}`
        : "(too short to mask)",
  });
  return { authToken, tpn, scriptUrl: FTD_SCRIPT(), live: isLive() };
});

// GOOGLE_MERCHANT_ID comes from the Google Pay Business Console
// (pay.google.com/business/console) — a separate signup from iPOSpays.
// "N/A" is a valid placeholder for TEST mode while that's pending; swap in
// the real ID and flip GOOGLE_PAY_MODE to "PRODUCTION" once it's issued.
export const getGooglePayConfig = createServerFn({ method: "GET" }).handler(async () => {
  const merchantId = process.env.GOOGLE_MERCHANT_ID?.trim() || "N/A";
  const mode = (
    process.env.GOOGLE_PAY_MODE?.trim() || (isLive() ? "PRODUCTION" : "TEST")
  ).toUpperCase();
  return { scriptUrl: GPAY_SCRIPT(), merchantId, mode };
});

export const chargeWithToken = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        paymentTokenId: z.string().min(8).optional(),
        // Encrypted payload from iPOSpays' gpay.js callback — opaque to us,
        // passed straight through to iposTransact's preferences.GooglePay.
        googlePayToken: z.record(z.string(), z.unknown()).optional(),
        amountCents: z.number().int().positive().max(100_000_00),
        referenceId: z.string().min(1).max(40),
        invoiceNumber: z.string().max(40).optional(),
      })
      .refine((v) => v.paymentTokenId || v.googlePayToken, {
        message: "Either paymentTokenId or googlePayToken is required",
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { iposCharge } = await import("@/server/ipospays.server");
    return iposCharge(data);
  });
