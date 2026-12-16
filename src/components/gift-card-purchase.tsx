import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Lock, Mail, Printer, ScanBarcode } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { getFtdConfig } from "@/lib/ipospays.functions";
import { purchaseGiftCard } from "@/lib/gift-cards.functions";
import {
  normalizeCardNumber,
  normalizeCvv,
  normalizeExpiry,
  sanitizeAndValidateCardFields,
} from "@/lib/card-fields";
import {
  GIFT_CARD_MAX_CENTS,
  GIFT_CARD_MIN_CENTS,
  GIFT_CARD_PRESETS_CENTS,
  type GiftCardSite,
  formatCents,
} from "@/lib/gift-cards";
import cardFront from "@/assets/gift-card-front.png";

type FtdWindow = {
  postData?: () => Promise<{ payment_token_id?: string; paymentTokenId?: string } | undefined>;
};

const inputCls =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary";

/**
 * The whole gift card purchase: card artwork plus the order form.
 * `eager` loads the card-payment script on mount (the dedicated page); without
 * it the script loads on first interaction, so pages that merely embed the
 * form (the home page) don't load payment code for every visitor.
 */
export function GiftCardPurchase({ from, eager }: { from?: GiftCardSite; eager?: boolean }) {
  const navigate = useNavigate();
  const purchase = useServerFn(purchaseGiftCard);

  const [amountCents, setAmountCents] = useState(5000);
  const [custom, setCustom] = useState("");
  const [forSomeone, setForSomeone] = useState(true);
  const [purchaserName, setPurchaserName] = useState("");
  const [purchaserEmail, setPurchaserEmail] = useState("");
  const [purchaserPhone, setPurchaserPhone] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [giftMessage, setGiftMessage] = useState("");
  const [ftdReady, setFtdReady] = useState(false);
  const [wantFtd, setWantFtd] = useState(!!eager);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!wantFtd) return;
    if (document.getElementById("ftd")) {
      setFtdReady(true);
      return;
    }
    (async () => {
      try {
        const cfg = await getFtdConfig();
        const s = document.createElement("script");
        s.id = "ftd";
        s.src = cfg.scriptUrl;
        s.setAttribute("security_key", cfg.authToken);
        s.setAttribute("data-tpn", cfg.tpn);
        s.defer = true;
        s.onload = () => setFtdReady(true);
        s.onerror = () => toast.error("Could not load secure card form.");
        document.head.appendChild(s);
      } catch (e) {
        console.error(e);
        toast.error("Card payments are not configured yet.");
      }
    })();
  }, [wantFtd]);

  const customCents = custom ? Math.round(Number(custom) * 100) : null;
  const finalCents = customCents ?? amountCents;
  const amountValid =
    Number.isFinite(finalCents) &&
    finalCents >= GIFT_CARD_MIN_CENTS &&
    finalCents <= GIFT_CARD_MAX_CENTS;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!amountValid) {
      toast.error(
        `Choose an amount between ${formatCents(GIFT_CARD_MIN_CENTS)} and ${formatCents(GIFT_CARD_MAX_CENTS)}.`,
      );
      return;
    }
    const emailOk = (v: string) => z.string().email().safeParse(v.trim()).success;
    if (!purchaserName.trim() || !emailOk(purchaserEmail)) {
      toast.error("Enter your name and a valid email.");
      return;
    }
    if (forSomeone && !emailOk(recipientEmail)) {
      toast.error("Enter a valid email for the person receiving the card.");
      return;
    }
    const w = window as unknown as FtdWindow;
    if (!ftdReady || typeof w.postData !== "function") {
      toast.error("Card form is still loading. Please wait a moment.");
      return;
    }
    const cardError = sanitizeAndValidateCardFields();
    if (cardError) {
      toast.error(cardError);
      return;
    }

    setSubmitting(true);
    try {
      const tok = await w.postData();
      const paymentTokenId = tok?.payment_token_id ?? tok?.paymentTokenId;
      if (!paymentTokenId) {
        console.error("FTD tokenization returned no token:", tok);
        toast.error("Card details are invalid. Please check and try again.");
        return;
      }
      const res = await purchase({
        data: {
          paymentTokenId,
          amountCents: finalCents,
          sourceSite: from ?? "takeout",
          purchaserName,
          purchaserEmail,
          purchaserPhone: purchaserPhone || null,
          recipientName: forSomeone ? recipientName || null : null,
          recipientEmail: forSomeone ? recipientEmail : null,
          giftMessage: forSomeone ? giftMessage || null : null,
        },
      });
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      navigate({ to: "/gift-card/$token", params: { token: res.viewToken } });
    } catch (err) {
      console.error(err);
      toast.error("Something went wrong. If you were charged, please call us before retrying.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="grid gap-8 md:grid-cols-[1fr_1.1fr]">
        <div>
          <div className="relative overflow-hidden rounded-2xl bg-black shadow-lg">
            <img src={cardFront} alt="The Famous Kosher Nosh gift card" className="block w-full" />
            {amountValid && (
              <div className="absolute right-[3%] top-[4%] rounded-full bg-white px-3 py-1 text-lg font-black text-black">
                {formatCents(finalCents)}
              </div>
            )}
          </div>
          <ul className="mt-6 space-y-3 text-sm text-muted-foreground">
            <li className="flex gap-3">
              <Mail className="mt-0.5 size-4 shrink-0 text-primary" /> Delivered by email right
              after payment, to you or straight to the person you're treating.
            </li>
            <li className="flex gap-3">
              <Printer className="mt-0.5 size-4 shrink-0 text-primary" /> Print it at home or show
              it on a phone.
            </li>
            <li className="flex gap-3">
              <ScanBarcode className="mt-0.5 size-4 shrink-0 text-primary" /> Scanned at the
              register in Glen Rock or Cresskill, like our in-store cards.
            </li>
          </ul>
        </div>

        <form
          onSubmit={submit}
          onFocusCapture={() => setWantFtd(true)}
          onPointerDownCapture={() => setWantFtd(true)}
          className="space-y-6 rounded-2xl border border-border bg-card p-5"
        >
          <fieldset>
            <legend className="mb-2 text-sm font-bold">Amount</legend>
            <div className="grid grid-cols-3 gap-2">
              {GIFT_CARD_PRESETS_CENTS.map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-pressed={!custom && amountCents === c}
                  onClick={() => {
                    setAmountCents(c);
                    setCustom("");
                  }}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition ${
                    !custom && amountCents === c
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:border-primary"
                  }`}
                >
                  {formatCents(c)}
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs text-muted-foreground">
              Or another amount ({formatCents(GIFT_CARD_MIN_CENTS)}–
              {formatCents(GIFT_CARD_MAX_CENTS)})
              <input
                value={custom}
                onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))}
                inputMode="decimal"
                placeholder="$"
                className={`${inputCls} mt-1`}
              />
            </label>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-bold">Who is it for?</legend>
            <div className="grid grid-cols-2 gap-2">
              {[
                { v: true, label: "Email it to someone" },
                { v: false, label: "Send it to me" },
              ].map((o) => (
                <button
                  type="button"
                  key={o.label}
                  aria-pressed={forSomeone === o.v}
                  onClick={() => setForSomeone(o.v)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                    forSomeone === o.v
                      ? "border-primary bg-primary/10"
                      : "border-border bg-background hover:border-primary"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {forSomeone && (
              <div className="mt-3 grid gap-3">
                <input
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Their name"
                  aria-label="Recipient name"
                  maxLength={80}
                  className={inputCls}
                />
                <input
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  type="email"
                  placeholder="Their email"
                  aria-label="Recipient email"
                  maxLength={200}
                  className={inputCls}
                />
                <input
                  value={purchaserName}
                  onChange={(e) => setPurchaserName(e.target.value)}
                  placeholder="From (your name)"
                  aria-label="From (your name)"
                  autoComplete="name"
                  maxLength={80}
                  className={inputCls}
                />
                <textarea
                  value={giftMessage}
                  onChange={(e) => setGiftMessage(e.target.value)}
                  placeholder="Your message to them (optional)"
                  aria-label="Gift message"
                  maxLength={300}
                  rows={3}
                  className={inputCls}
                />
                <p className="text-xs text-muted-foreground">
                  Their email will say “{purchaserName.trim() || "Your name"} sent you a{" "}
                  {amountValid ? formatCents(finalCents) : ""} gift card”, with your message.
                </p>
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-bold">Your details</legend>
            <div className="grid gap-3">
              {!forSomeone && (
                <input
                  value={purchaserName}
                  onChange={(e) => setPurchaserName(e.target.value)}
                  placeholder="Your name"
                  aria-label="Your name"
                  autoComplete="name"
                  maxLength={80}
                  className={inputCls}
                />
              )}
              <input
                value={purchaserEmail}
                onChange={(e) => setPurchaserEmail(e.target.value)}
                type="email"
                placeholder="Your email (for the receipt and a copy of the card)"
                aria-label="Your email"
                autoComplete="email"
                maxLength={200}
                className={inputCls}
              />
              <input
                value={purchaserPhone}
                onChange={(e) => setPurchaserPhone(e.target.value)}
                type="tel"
                placeholder="Phone (optional)"
                aria-label="Your phone"
                autoComplete="tel"
                maxLength={32}
                className={inputCls}
              />
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <Lock className="size-3.5" /> Payment
            </legend>
            <div className="grid gap-3">
              <input
                id="ccnumber"
                placeholder="Card number"
                aria-label="Card number"
                autoComplete="cc-number"
                inputMode="numeric"
                maxLength={19}
                onInput={(e) => {
                  e.currentTarget.value = normalizeCardNumber(e.currentTarget.value);
                }}
                className={inputCls}
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  id="ccexpiry"
                  placeholder="MM / YY"
                  aria-label="Card expiry"
                  autoComplete="cc-exp"
                  inputMode="numeric"
                  maxLength={5}
                  onInput={(e) => {
                    e.currentTarget.value = normalizeExpiry(e.currentTarget.value);
                  }}
                  className={inputCls}
                />
                <input
                  id="cccvv"
                  placeholder="CVV"
                  aria-label="Card security code"
                  autoComplete="cc-csc"
                  inputMode="numeric"
                  maxLength={4}
                  onInput={(e) => {
                    e.currentTarget.value = normalizeCvv(e.currentTarget.value);
                  }}
                  className={inputCls}
                />
              </div>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {ftdReady
                ? "Card data is sent directly to iPOSpays. We never see or store it."
                : wantFtd
                  ? "Loading secure form…"
                  : "Secure card payment by iPOSpays."}
            </p>
          </fieldset>

          <button
            type="submit"
            disabled={submitting || (wantFtd && !ftdReady) || !amountValid}
            className="w-full rounded-full bg-primary px-6 py-3.5 text-sm font-black uppercase tracking-wider text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {submitting
              ? "Processing…"
              : amountValid
                ? `Buy ${formatCents(finalCents)} gift card`
                : "Choose an amount"}
          </button>
          <p className="text-center text-[11px] text-muted-foreground">
            Gift cards are non-refundable and not redeemable for cash except where required by law.
            Lost or stolen cards will not be replaced.
          </p>
          {/* iPOSpays FTD requires a button with id payButton in scope */}
          <button id="payButton" type="button" className="hidden" aria-hidden />
        </form>
      </div>
    </>
  );
}
