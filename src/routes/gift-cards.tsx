import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { GiftCardPurchase } from "@/components/gift-card-purchase";
import { GIFT_CARD_SITES } from "@/lib/gift-cards";

export const Route = createFileRoute("/gift-cards")({
  // catering. and holidays. link here with ?from=catering / ?from=holidays so
  // each sale is attributed to the site the customer came from.
  validateSearch: (search) =>
    z.object({ from: z.enum(GIFT_CARD_SITES).optional().catch(undefined) }).parse(search),
  head: () => ({
    meta: [
      { title: "Gift Cards — The Famous Kosher Nosh" },
      {
        name: "description",
        content:
          "Send a Kosher Nosh gift card by email in minutes. Printable, never expires, and good at our Glen Rock and Cresskill delis.",
      },
      { property: "og:title", content: "Gift Cards — The Famous Kosher Nosh" },
    ],
  }),
  component: GiftCardsPage,
});

function GiftCardsPage() {
  const { from } = Route.useSearch();
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <header className="mb-8">
        <span className="text-xs font-bold uppercase tracking-[0.3em] text-primary">
          Give the gift of deli
        </span>
        <h1 className="mt-2 font-display text-4xl tracking-wide sm:text-5xl">Gift Cards</h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          Emailed instantly and ready to print. Good at both Kosher Nosh locations, with no
          expiration date and no fees.
        </p>
      </header>
      <GiftCardPurchase from={from} eager />
    </div>
  );
}
