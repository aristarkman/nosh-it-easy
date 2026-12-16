-- The red announcement bar at the top of the site. One row only.
CREATE TABLE IF NOT EXISTS public.site_announcement (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT true,
  message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 200),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.site_announcement (message)
VALUES ('🥳 OUR CRESSKILL STORE IS NOW OPEN 9:00AM ON SATURDAY & SUNDAY!')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.site_announcement ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.site_announcement TO anon, authenticated;
GRANT INSERT, UPDATE ON public.site_announcement TO authenticated;

DROP POLICY IF EXISTS "anyone reads site_announcement" ON public.site_announcement;
CREATE POLICY "anyone reads site_announcement" ON public.site_announcement
  FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS "admins manage site_announcement" ON public.site_announcement;
CREATE POLICY "admins manage site_announcement" ON public.site_announcement
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
