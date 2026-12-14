import { createFileRoute, Link } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { GiftCardBarcode } from "@/components/gift-card-barcode";
import { getGiftCard } from "@/lib/gift-cards.functions";
import { GIFT_CARD_TERMS, formatCents } from "@/lib/gift-cards";
import cardFront from "@/assets/gift-card-front.png";

export const Route = createFileRoute("/gift-card/$token")({
  loader: ({ params }) => getGiftCard({ data: { token: params.token } }),
  head: () => ({
    meta: [
      { title: "Your Gift Card — The Kosher Nosh" },
      // The link is the key to the card: keep it out of search engines and
      // out of Referer headers sent to other sites.
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: GiftCardPage,
});

function GiftCardPage() {
  const card = Route.useLoaderData();

  if (!card.ok || card.voided) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="font-display text-3xl">
          {card.ok ? "This gift card was cancelled" : "Gift card not found"}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {card.ok
            ? "Please call the store if you think this is a mistake."
            : "Check the link in your email, or call the store for help."}
        </p>
        <Link
          to="/gift-cards"
          className="mt-6 inline-block rounded-full bg-primary px-6 py-3 text-sm font-bold text-primary-foreground"
        >
          Buy a gift card
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10 print:max-w-none print:p-0">
      <div className="mb-6 flex items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="font-display text-3xl">Your gift card</h1>
          <p className="text-sm text-muted-foreground">
            Print it, or show this page at the register.
          </p>
        </div>
        <button
          onClick={() => window.print()}
          className="inline-flex shrink-0 items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground"
        >
          <Printer className="size-4" /> Print
        </button>
      </div>

      <div className="gift-card-print mx-auto w-full max-w-[5in] space-y-4">
        <div className="relative overflow-hidden rounded-2xl bg-black shadow-lg print:rounded-none print:shadow-none">
          <img src={cardFront} alt="The Famous Kosher Nosh gift card" className="block w-full" />
          <div
            className="absolute right-[3%] top-[4%] rounded-full bg-white px-3 py-1 text-lg font-black text-black"
            style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}
          >
            {formatCents(card.amountCents)}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-white p-6 text-center text-black print:rounded-none">
          {(card.recipientName || card.giftMessage) && (
            <div className="mb-5 text-sm">
              {card.recipientName && (
                <div>
                  To <strong>{card.recipientName}</strong>, from{" "}
                  <strong>{card.purchaserName}</strong>
                </div>
              )}
              {card.giftMessage && (
                <p className="mt-2 whitespace-pre-line italic">“{card.giftMessage}”</p>
              )}
            </div>
          )}
          <GiftCardBarcode value={card.cardNumber} className="mx-auto h-24 w-full max-w-[3.4in]" />
          <div className="mt-2 font-mono text-2xl font-bold tracking-widest">{card.cardNumber}</div>
          <div className="mt-1 text-sm font-semibold">Value: {formatCents(card.amountCents)}</div>
          <div className="mt-5 space-y-0.5 text-[11px] leading-snug text-neutral-600">
            {GIFT_CARD_TERMS.map((t) => (
              <p key={t}>{t}</p>
            ))}
          </div>
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-muted-foreground print:hidden">
        Treat this page like cash: anyone with the card number can spend it. The amount shown is the
        original value; ask at the register for your current balance.
      </p>
    </div>
  );
}
