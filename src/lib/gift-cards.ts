// Shared gift card constants (safe for client and server).

export const GIFT_CARD_PRESETS_CENTS = [2500, 5000, 7500, 10000, 15000, 25000];
export const GIFT_CARD_MIN_CENTS = 1000;
export const GIFT_CARD_MAX_CENTS = 50000;

export const GIFT_CARD_SITES = ["takeout", "catering", "holidays"] as const;
export type GiftCardSite = (typeof GIFT_CARD_SITES)[number];

export const GIFT_CARD_SITE_LABEL: Record<GiftCardSite, string> = {
  takeout: "Takeout",
  catering: "Catering",
  holidays: "Holidays",
};

export const GIFT_CARD_TERMS = [
  "This card is redeemable for goods and services at The Kosher Nosh locations.",
  "This card has no expiration date and no dormancy or service fees.",
  "Not redeemable for cash except where required by law.",
  "Lost or stolen cards will not be replaced.",
];

/** How a caller paid for a card that staff issued from the admin screen. */
export const MANUAL_PAYMENT_METHODS = {
  terminal: "Card terminal",
  cash: "Cash",
  check: "Check",
  comp: "Complimentary",
} as const;
export type ManualPaymentMethod = keyof typeof MANUAL_PAYMENT_METHODS;

export function formatCents(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

/** 8274619305 -> "8274 619 305" for reading aloud / keying in. */
export function formatCardNumber(n: string): string {
  return n.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3");
}
