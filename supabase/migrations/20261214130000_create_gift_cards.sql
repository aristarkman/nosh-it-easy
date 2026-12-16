-- Online gift cards sold from takeout / catering / holidays.
-- Card numbers are 10 digits starting with 8 (store-printed cards start with 6),
-- random rather than sequential so a valid number can't be guessed from another.
-- Biyo has no gift card API, so every paid card sits in a staff queue
-- (biyo_loaded_at IS NULL) until someone loads it with Biyo's "Add Funds".
CREATE TABLE IF NOT EXISTS public.gift_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_number TEXT NOT NULL UNIQUE CHECK (card_number ~ '^8[0-9]{9}$'),
  -- Unguessable token for the printable card link; the number is never in a URL.
  view_token TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 500 AND 100000),
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'paid', 'payment_failed', 'void')),
  source_site TEXT NOT NULL DEFAULT 'takeout'
    CHECK (source_site IN ('takeout', 'catering', 'holidays')),
  purchaser_name TEXT NOT NULL,
  purchaser_email TEXT NOT NULL,
  purchaser_phone TEXT,
  recipient_name TEXT,
  recipient_email TEXT,
  gift_message TEXT,
  payment_reference TEXT NOT NULL UNIQUE,
  payment_meta JSONB,
  paid_at TIMESTAMPTZ,
  emailed_at TIMESTAMPTZ,
  email_error TEXT,
  biyo_loaded_at TIMESTAMPTZ,
  biyo_loaded_by UUID,
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gift_cards_biyo_queue_idx
  ON public.gift_cards (paid_at)
  WHERE status = 'paid' AND biyo_loaded_at IS NULL;

ALTER TABLE public.gift_cards ENABLE ROW LEVEL SECURITY;
-- No policies: only server functions using the service-role client touch this
-- table. Browsers never read card numbers directly.
REVOKE ALL ON public.gift_cards FROM anon;
REVOKE ALL ON public.gift_cards FROM authenticated;
