import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { MapPin, Clock, Phone, ArrowRight, ArrowDown, Gift, Mail } from "lucide-react";
import { LOCATIONS, useOrder, type LocationId } from "@/lib/order-context";
import { useStoreHours } from "@/lib/use-store-hours";
import { HomeVanBanner } from "@/components/HomeVanBanner";
import { GiftCardPurchase } from "@/components/gift-card-purchase";


export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Order Online — The Famous Kosher Nosh (Glen Rock & Cresskill, NJ)" },
      {
        name: "description",
        content:
          "Order pickup or delivery from The Famous Kosher Nosh. Choose Glen Rock or Cresskill, NJ to browse the full deli menu.",
      },
      { property: "og:title", content: "Order Online — The Famous Kosher Nosh" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "Pick Glen Rock or Cresskill to start your pickup or delivery order.",
      },
    ],
  }),
  component: LocationPick,
});

function LocationPick() {
  const { setLocation, location } = useOrder();
  const { todayLabel, isOpenNow, loaded } = useStoreHours();
  const navigate = useNavigate();
  // The delivery truck drives over the bottom of the screen; once someone
  // turns to gift cards it gets out of the way of the form.
  const [hideVan, setHideVan] = useState(false);

  const choose = (id: LocationId) => {
    setLocation(id);
    navigate({ to: "/order-type" });
  };

  return (
    <div>
      {!hideVan && <HomeVanBanner />}

      {/* Location chooser */}
      <div className="mx-auto max-w-6xl px-4 pb-20 pt-14">
        <div className="mb-8 text-center">
          <span className="text-xs font-bold uppercase tracking-[0.3em] text-primary">
            Order online
          </span>
          <h2 className="mt-2 font-display text-4xl tracking-wide sm:text-5xl">
            Choose your location
          </h2>
        </div>
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LOCATIONS.map((l) => {
            const active = l.id === location;
            const open = loaded ? isOpenNow(l.id) : null;
            return (
              <button
                key={l.id}
                onClick={() => choose(l.id)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-card p-6 text-left transition hover:-translate-y-0.5 hover:border-primary hover:shadow-[var(--shadow-pop)] ${
                  active ? "border-primary ring-2 ring-primary/30" : "border-border"
                }`}
              >
                <div className="flex w-full items-start justify-between">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.25em] text-primary">
                      The Kosher Nosh
                    </div>
                    <h3 className="mt-1 font-display text-3xl tracking-wide text-foreground">
                      {l.name}
                    </h3>
                  </div>
                  {open !== null && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-foreground px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-background">
                      <span className={`size-1.5 rounded-full ${open ? "bg-primary" : "bg-muted-foreground"}`} /> {open ? "Open" : "Closed"}
                    </span>
                  )}
                </div>
                <ul className="mt-5 space-y-2 text-sm text-muted-foreground">
                  <li className="flex items-center gap-2">
                    <MapPin className="size-4 text-primary" /> {l.address}
                  </li>
                  <li className="flex items-center gap-2">
                    <Clock className="size-4 text-primary" /> {todayLabel(l.id) || l.hours}
                  </li>
                  <li className="flex items-center gap-2">
                    <Phone className="size-4 text-primary" /> {l.phone}
                  </li>
                </ul>
                <div className="mt-auto flex w-full items-center justify-between pt-6">
                  <span className="text-sm font-bold uppercase tracking-wider text-foreground">
                    Order from {l.name}
                  </span>
                  <ArrowRight className="size-5 text-primary transition group-hover:translate-x-1" />
                </div>
              </button>
            );
          })}
          <a
            href="#gift-cards"
            onClick={() => setHideVan(true)}
            className="group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-foreground p-6 text-left text-background transition hover:-translate-y-0.5 hover:border-primary hover:shadow-[var(--shadow-pop)] sm:col-span-2 lg:col-span-1"
          >
            <div className="text-[11px] font-bold uppercase tracking-[0.25em] text-primary">
              The Kosher Nosh
            </div>
            <h3 className="mt-1 font-display text-3xl tracking-wide">Digital Gift Card</h3>
            <ul className="mt-5 space-y-2 text-sm text-background/70">
              <li className="flex items-center gap-2">
                <Mail className="size-4 text-primary" /> Emailed instantly, ready to print
              </li>
              <li className="flex items-center gap-2">
                <Gift className="size-4 text-primary" /> $10 to $500, no expiration or fees
              </li>
              <li className="flex items-center gap-2">
                <MapPin className="size-4 text-primary" /> Good at Glen Rock &amp; Cresskill
              </li>
            </ul>
            <div className="mt-auto flex items-center justify-between pt-6">
              <span className="text-sm font-bold uppercase tracking-wider">Buy a gift card</span>
              <ArrowDown className="size-5 text-primary transition group-hover:translate-y-1" />
            </div>
          </a>
        </section>

        <p className="mt-10 text-center text-xs text-muted-foreground">
          Catering or large orders?{" "}
          <Link to="/" className="underline decoration-primary/40 underline-offset-4 hover:text-primary">
            Call the deli direct
          </Link>
          .
        </p>
      </div>

      {/* Digital gift cards: bought right here, no click-through */}
      <section
        id="gift-cards"
        onPointerDownCapture={() => setHideVan(true)}
        onFocusCapture={() => setHideVan(true)}
        className="scroll-mt-32 border-t border-border bg-card/40"
      >
        <div className="mx-auto max-w-5xl px-4 py-14">
          <div className="mb-8 text-center">
            <span className="text-xs font-bold uppercase tracking-[0.3em] text-primary">
              Give the gift of deli
            </span>
            <h2 className="mt-2 font-display text-4xl tracking-wide sm:text-5xl">
              Digital gift cards
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
              Buy one right here. It is emailed instantly, ready to print, and good at both
              locations with no expiration date and no fees.
            </p>
          </div>
          <GiftCardPurchase />
        </div>
      </section>
    </div>
  );
}
