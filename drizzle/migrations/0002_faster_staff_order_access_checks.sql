ALTER POLICY "staff read scoped orders" ON public.orders
  USING (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IN (SELECT public.current_user_locations())
  );

ALTER POLICY "staff update scoped orders" ON public.orders
  USING (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IN (SELECT public.current_user_locations())
  )
  WITH CHECK (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IN (SELECT public.current_user_locations())
  );

ALTER POLICY "customers read own orders" ON public.orders
  USING (user_id = (SELECT auth.uid()));

ALTER POLICY "staff read scoped alerts" ON public.system_alerts
  USING (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IS NULL
    OR location_id IN (SELECT public.current_user_locations())
  );

ALTER POLICY "staff acknowledge scoped alerts" ON public.system_alerts
  USING (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IS NULL
    OR location_id IN (SELECT public.current_user_locations())
  )
  WITH CHECK (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR location_id IS NULL
    OR location_id IN (SELECT public.current_user_locations())
  );

-- Exact duplicate of orders_location_created_idx (location_id, created_at DESC)
DROP INDEX IF EXISTS public.orders_location_idx;

-- Scheduled deliveries still waiting for a driver (checked every 5 minutes)
CREATE INDEX IF NOT EXISTS orders_pending_scheduled_idx
  ON public.orders (when_type, order_type, scheduled_time)
  WHERE shipday_order_id IS NULL;