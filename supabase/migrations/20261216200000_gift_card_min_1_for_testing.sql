-- TEMPORARY while testing: allow $1 gift cards. The app enforces the real
-- minimum (GIFT_CARD_MIN_CENTS); this only widens the database's safety net.
ALTER TABLE public.gift_cards DROP CONSTRAINT IF EXISTS gift_cards_amount_cents_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_amount_cents_check
  CHECK (amount_cents BETWEEN 100 AND 100000);
